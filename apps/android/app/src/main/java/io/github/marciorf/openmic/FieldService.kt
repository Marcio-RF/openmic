package io.github.marciorf.openmic

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.InputMethod
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Rect
import android.os.Build
import android.os.IBinder
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.view.inputmethod.EditorInfo
import androidx.annotation.RequiresApi
import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.diagnostics.InsertionAttempt
import io.github.marciorf.openmic.dictation.AndroidDictation
import io.github.marciorf.openmic.dictation.Dictation
import io.github.marciorf.openmic.dictation.DictationState
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.FabWindow
import io.github.marciorf.openmic.field.NodeField
import io.github.marciorf.openmic.field.duringDictation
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
 * puts the text of a Ditado in the field in focus. The decisions are in the
 * packages `field` and `dictation`; this class only connects them to Android.
 */
class FieldService : AccessibilityService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var fabWindow: FabWindow? = null
    private var recheck: Job? = null

    /** Null until [CoreService] is there. It ends with this service, and a Ditado in progress is then cancelled. */
    private var dictation: Dictation? = null

    /** Keeps the core loaded also without a screen, and after the phone restarts. */
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) =
            connectDictation((binder as CoreService.LocalBinder).service)

        // It is in this same process, so they end together.
        override fun onServiceDisconnected(name: ComponentName) = Unit
    }

    /** The last one that said it got the focus, or that a search found with it. */
    private var lastFocused: AccessibilityNodeInfo? = null

    /** The field of the last insertion, while the dev variant follows its changes. */
    private var followed: Pair<AccessibilityNodeInfo, NodeField>? = null

    override fun onServiceConnected() {
        fabWindow = FabWindow(this, ::onFabClick)
        enabledState.value = true
        Log.i(TAG, "The Accessibility Service started")
        bindService(Intent(this, CoreService::class.java), connection, Context.BIND_AUTO_CREATE)
        try {
            CoreService.start(this)
        } catch (error: IllegalStateException) {
            // It runs anyway, and comes to the foreground at the first Ditado.
            Log.w(TAG, "The service will start in the foreground later: ${error.kinds()}")
        }
        refreshFab()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        scope.cancel()
        dictation = null
        unbindService(connection)
        fabWindow?.update(SERVICE_OFF)
        fabWindow = null
        fabState.value = SERVICE_OFF
        followed = null
        lastFocused = null
        // It has the text of a field, and nothing follows that field anymore.
        attemptState.value = null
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
        val fabWindow = fabWindow ?: return
        val keyboard = keyboard()
        val node = if (keyboard == null) null else fieldInFocus()
        val resting = fab(keyboard, node?.toFocusedField(editorInputType(node)), fabWindow.size, fabWindow.margin)
        val now = if (isDictating) resting.duringDictation(before = fabState.value) else resting
        fabWindow.update(now)
        if (now != fabState.value) Log.i(TAG, "FAB: $now, app=${node?.packageName}")
        fabState.value = now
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
        // Keeping what it finds saves the search the next time.
        return last ?: focus.focusedFieldInside()?.also { lastFocused = it } ?: focus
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

    private val isDictating get() = dictation?.state?.value.let { it != null && it != DictationState.IDLE }

    private fun connectDictation(core: CoreService) {
        val platform = AndroidDictation(this, core.keyVault::read, ::insertInFocus)
        val dictation = Dictation(scope, platform, core.recorder, core.speechToText) { Log.i(TAG, it) }
        this.dictation = dictation
        scope.launch {
            try {
                dictation.state.collect {
                    core.show(it)
                    fabWindow?.show(it)
                    // The rule of the keyboard only holds at rest.
                    refreshFab()
                }
            } finally {
                core.show(DictationState.IDLE)
            }
        }
    }

    private fun onFabClick() {
        // Null for a moment after this service starts.
        val dictation = dictation ?: return
        // The field can have changed since the FAB showed up.
        refreshFab()
        if (fabState.value is Fab.Shown) dictation.onFabClick()
    }

    /** False when the text did not go in. */
    private suspend fun insertInFocus(text: String): Boolean {
        val node = fieldInFocus() ?: return false
        val field = NodeField(
            node,
            getSystemService(ClipboardManager::class.java),
            inFocus = { fieldInFocus() == node },
            editorInputType = { editorInputType(node) },
        ) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null else editor(node)?.currentInputConnection
        }
        followed = null
        attemptState.value = null
        val result = insert(text, field)
        if (result == null) {
            Log.i(TAG, "The insertion stopped: the field is secret")
            return false
        }
        val attempt = InsertionAttempt(node.packageName?.toString().orEmpty(), System.currentTimeMillis(), result)
        Log.i(TAG, "$attempt")
        // It has the text of a field, and only the screen of the dev variant shows it.
        if (resources.getBoolean(R.bool.diagnostics)) {
            attemptState.value = attempt
            followed = node to field
        }
        return result.wentIn
    }

    private fun follow() {
        val (node, field) = followed ?: return
        val attempt = attemptState.value ?: return
        val focused = if (fieldInFocus() == node && node.refresh()) node.toFocusedField(editorInputType(node)) else null
        if (focused?.secret == true) {
            followed = null
            attemptState.value = null
            return
        }
        val text = if (focused == null) null else field.read()?.text
        val next = attempt.follow(focused, text, System.currentTimeMillis())
        if (next == null) followed = null else attemptState.value = next
    }

    companion object {
        private const val TAG = "OpenMic"

        private val SERVICE_OFF = Fab.Hidden(Fab.Reason.SERVICE_OFF)

        private val enabledState = MutableStateFlow(false)
        private val fabState = MutableStateFlow<Fab>(SERVICE_OFF)
        private val attemptState = MutableStateFlow<InsertionAttempt?>(null)

        /** Whether the user has the Accessibility Service on. */
        val enabled: StateFlow<Boolean> = enabledState.asStateFlow()

        /** Whether the FAB shows now, and why not. */
        val fab: StateFlow<Fab> = fabState.asStateFlow()

        /** The last insertion, in the dev variant. It stays only in memory and while the service is on, because it has the text of a field. */
        val lastAttempt: StateFlow<InsertionAttempt?> = attemptState.asStateFlow()
    }
}
