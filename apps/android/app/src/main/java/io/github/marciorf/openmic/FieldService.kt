package io.github.marciorf.openmic

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.InputMethod
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.view.inputmethod.EditorInfo
import androidx.annotation.RequiresApi
import io.github.marciorf.openmic.diagnostics.InsertionAttempt
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.FabOverlay
import io.github.marciorf.openmic.field.NodeField
import io.github.marciorf.openmic.field.fab
import io.github.marciorf.openmic.field.focusedFieldInside
import io.github.marciorf.openmic.field.insert
import io.github.marciorf.openmic.field.isFocusedField
import io.github.marciorf.openmic.field.toFocusedField
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The Accessibility Service: it shows the FAB while the keyboard is open, and
 * a touch on the FAB writes a fixed text in the field in focus and reads it.
 * The decisions are in the package `field`; this class only connects them to
 * Android.
 */
class FieldService : AccessibilityService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var overlay: FabOverlay? = null
    private var fab: Fab? = null
    private var recheck: Job? = null
    private var insertion: Job? = null

    /** The last one that said it got the focus. */
    private var lastFocused: AccessibilityNodeInfo? = null

    /** The field of the last attempt, while the app follows its changes. */
    private var followed: Pair<AccessibilityNodeInfo, NodeField>? = null

    override fun onServiceConnected() {
        overlay = FabOverlay(this, ::onFabClick)
        enabledState.value = true
        Log.i(TAG, "The Accessibility Service started")
        refreshFab()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        scope.cancel()
        overlay?.update(Fab.Hidden(Fab.Reason.KEYBOARD_CLOSED))
        overlay = null
        followed = null
        lastFocused = null
        enabledState.value = false
        return super.onUnbind(intent)
    }

    override fun onInterrupt() = Unit

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED) return follow()
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_FOCUSED) lastFocused = event.source
        fieldMayHaveChanged()
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    override fun onCreateInputMethod(): InputMethod = object : InputMethod(this) {
        override fun onStartInput(attribute: EditorInfo, restarting: Boolean) {
            super.onStartInput(attribute, restarting)
            fieldMayHaveChanged()
        }
    }

    private fun fieldMayHaveChanged() {
        refreshFab()
        // The event can come before the app or the keyboard finishes the change.
        recheck?.cancel()
        recheck = scope.launch {
            delay(300.milliseconds)
            refreshFab()
        }
    }

    private fun refreshFab() {
        val overlay = overlay ?: return
        val keyboard = keyboard()
        val node = if (keyboard == null) null else fieldInFocus()
        val now = fab(keyboard, node?.toFocusedField(editorInputType(node)), overlay.size, overlay.margin)
        overlay.update(now)
        if (now != fab) Log.i(TAG, "FAB: $now, app=${node?.packageName}")
        fab = now
    }

    private fun keyboard(): Bounds? {
        val window = windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } ?: return null
        val bounds = Rect().also(window::getBoundsInScreen)
        return Bounds(bounds.left, bounds.top, bounds.right, bounds.bottom)
    }

    /**
     * The text field that has the focus. For a web page, Android answers with
     * a container of the page, and the field is somewhere inside it.
     */
    private fun fieldInFocus(): AccessibilityNodeInfo? {
        val focus = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return null
        if (focus.isEditable) return focus
        val last = lastFocused?.takeIf { it.windowId == focus.windowId && it.refresh() && it.isFocusedField() }
        return last ?: focus.focusedFieldInside() ?: focus
    }

    private fun editorInputType(node: AccessibilityNodeInfo): Int? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        return editor(node)?.currentInputEditorInfo?.inputType
    }

    /** The input of the app of [node], and not one that another app left behind. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun editor(node: AccessibilityNodeInfo): InputMethod? = inputMethod?.takeIf {
        it.currentInputStarted && it.currentInputEditorInfo?.packageName == node.packageName?.toString()
    }

    private fun onFabClick() {
        if (insertion?.isActive == true) return
        // The field can have changed since the FAB showed up.
        refreshFab()
        if (fab !is Fab.Shown) return
        val node = fieldInFocus() ?: return
        val field = NodeField(node, getSystemService(ClipboardManager::class.java), inFocus = { fieldInFocus() == node }) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null else editor(node)?.currentInputConnection
        }
        followed = null
        insertion = scope.launch {
            val result = insert(TEST_TEXT, field)
            val attempt = InsertionAttempt(node.packageName?.toString().orEmpty(), System.currentTimeMillis(), result)
            attemptState.value = attempt
            followed = node to field
            Log.i(TAG, "$attempt")
        }
    }

    private fun follow() {
        val (node, field) = followed ?: return
        val attempt = attemptState.value ?: return
        val focused = if (fieldInFocus() == node && node.refresh()) node.toFocusedField(editorInputType(node)) else null
        val text = if (focused == null || focused.secret) null else field.read()?.text
        val next = attempt.follow(focused, text, System.currentTimeMillis())
        if (next == null) followed = null else attemptState.value = next
    }

    companion object {
        private const val TAG = "OpenMic"

        /** Accents, more than one sentence, and nothing personal. */
        private const val TEST_TEXT = "Amanhã às três há reunião. O João leva o relatório, e a Conceição traz o café."

        private val enabledState = MutableStateFlow(false)
        private val attemptState = MutableStateFlow<InsertionAttempt?>(null)

        /** Whether the user has the Accessibility Service on. */
        val enabled: StateFlow<Boolean> = enabledState.asStateFlow()

        /** The last touch of the FAB. It stays only in memory, because it has the text of a field. */
        val lastAttempt: StateFlow<InsertionAttempt?> = attemptState.asStateFlow()
    }
}
