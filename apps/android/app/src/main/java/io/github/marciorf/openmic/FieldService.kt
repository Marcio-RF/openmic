package io.github.marciorf.openmic

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.InputMethod
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.view.inputmethod.EditorInfo
import androidx.annotation.RequiresApi
import io.github.marciorf.openmic.core.AppLog
import io.github.marciorf.openmic.diagnostics.AttemptFollower
import io.github.marciorf.openmic.diagnostics.InsertionAttempt
import io.github.marciorf.openmic.dictation.AndroidDictation
import io.github.marciorf.openmic.dictation.AndroidSounds
import io.github.marciorf.openmic.dictation.Dictation
import io.github.marciorf.openmic.dictation.OriginField
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.field.InputFocus
import io.github.marciorf.openmic.field.Insertion
import io.github.marciorf.openmic.field.NodeField
import io.github.marciorf.openmic.field.RestingFab
import io.github.marciorf.openmic.field.TextClipboard
import io.github.marciorf.openmic.field.focusedFieldInside
import io.github.marciorf.openmic.field.insert
import io.github.marciorf.openmic.field.isFocusedField
import io.github.marciorf.openmic.field.toFocusedField
import io.github.marciorf.openmic.observation.Learning
import io.github.marciorf.openmic.observation.NodeObservation
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetListener
import io.github.marciorf.openmic.widget.WidgetState
import io.github.marciorf.openmic.widget.WidgetWindow
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.AbstractLongTimeSource
import kotlin.time.DurationUnit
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
 * puts the text of a Ditado in the field in focus, where it then looks for a
 * Termo aprendido. The decisions are in the packages `field`, `dictation`,
 * `observation` and `widget`; this class only connects them to Android.
 */
class FieldService : AccessibilityService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var window: WidgetWindow? = null

    /** The FAB at rest. During a Ditado, the Widget can be elsewhere. */
    private var resting: RestingFab? = null

    /** The last one in the log. */
    private var logged: Fab = SERVICE_OFF
    private var app: CharSequence? = null
    private var recheck: Job? = null

    /** Null until [CoreService] is there. It ends with this service, and a Ditado in progress is then cancelled. */
    private var dictation: Dictation? = null
    private var core: CoreService? = null

    /** Null until [CoreService] is there. */
    private var learning: Learning? = null
    private val clipboard by lazy { TextClipboard(this) }

    /** Keeps the core loaded also without a screen, and after the phone restarts. */
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) =
            connectDictation((binder as CoreService.LocalBinder).service)

        // It is in this same process, so they end together.
        override fun onServiceDisconnected(name: ComponentName) = Unit
    }

    /** What the user does before there is a [dictation] is lost. */
    private val toDictation = object : WidgetListener {
        override fun onTouch() {
            // The field can have changed since the FAB showed up.
            refreshFab()
            dictation?.onTouch()
        }

        override fun onFinish() {
            dictation?.onFinish()
        }

        override fun onCancel() {
            dictation?.onCancel()
        }

        override fun onAct() {
            dictation?.onAct()
        }

        override fun onDiscard() {
            dictation?.onDiscard()
        }
    }

    /** The last one that said it got the focus, or that a search found with it. */
    private var lastFocused: AccessibilityNodeInfo? = null

    /** How many inputs the apps have started. */
    private var inputs = 0

    /** Only in the dev and fake variants. */
    private val follower by lazy { if (resources.getBoolean(R.bool.diagnostics)) AttemptFollower() else null }

    override fun onServiceConnected() {
        val resting = RestingFab(
            size = resources.getDimensionPixelSize(R.dimen.fab_size),
            margin = resources.getDimensionPixelSize(R.dimen.fab_margin),
            slop = ViewConfiguration.get(this).scaledTouchSlop,
            density = resources.displayMetrics.density,
            onPlace = ::onFab,
            keep = { core?.fabHeight?.keep(it) },
        )
        this.resting = resting
        window = WidgetWindow(this, resting, toDictation)
        enabledState.value = true
        AppLog.info("The Accessibility Service started")
        bindService(Intent(this, CoreService::class.java), connection, Context.BIND_AUTO_CREATE)
        try {
            CoreService.start(this)
        } catch (error: IllegalStateException) {
            // It runs anyway, and comes to the foreground at the first Ditado.
            AppLog.warning("The service will start in the foreground later", error)
        }
        refreshFab()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        dictation?.close()
        learning?.close()
        scope.cancel()
        dictation = null
        learning = null
        core = null
        unbindService(connection)
        window?.show(Widget.Hidden(Fab.Reason.SERVICE_OFF))
        window = null
        resting = null
        logged = SERVICE_OFF
        fabState.value = SERVICE_OFF
        follower?.forget()
        lastFocused = null
        enabledState.value = false
        return super.onUnbind(intent)
    }

    override fun onInterrupt() = Unit

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        window?.showAgain()
        fieldMayHaveChanged()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED) {
            follower?.onTextChanged()
            learning?.onChange()
            return
        }
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_FOCUSED) lastFocused = event.source
        fieldMayHaveChanged()
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    override fun onCreateInputMethod(): InputMethod = object : InputMethod(this) {
        override fun onStartInput(attribute: EditorInfo, restarting: Boolean) {
            super.onStartInput(attribute, restarting)
            // Also when it restarts: a web page is one view, and does that in each of its fields.
            inputs++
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
        val window = window ?: return
        val keyboard = keyboard()
        val node = if (keyboard == null) null else fieldInFocus()
        app = node?.packageName
        resting?.update(keyboard, node?.toFocusedField(editorInputType(node)), window.screen().top)
        learning?.onChange()
    }

    private fun onFab(now: Fab) {
        // Of a drag, only where it ends.
        if (now != logged && resting?.isDragged != true) {
            AppLog.info("FAB: $now, app=$app")
            logged = now
        }
        dictation?.onFab(now)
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

    /** What the field of [node] is now. Null when the user is no longer in it. */
    private fun focusedAt(node: AccessibilityNodeInfo): FocusedField? =
        if (fieldInFocus() == node && node.refresh()) node.toFocusedField(editorInputType(node)) else null

    private fun editorInputType(node: AccessibilityNodeInfo): Int? = editorInfo(node)?.inputType

    private fun editorInfo(node: AccessibilityNodeInfo): EditorInfo? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        return editor(node)?.currentInputEditorInfo
    }

    /** The input of the app of [node], and not one that another app left behind. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun editor(node: AccessibilityNodeInfo): InputMethod? = inputMethod?.takeIf {
        it.currentInputStarted && it.currentInputEditorInfo?.packageName == node.packageName?.toString()
    }

    private fun connectDictation(core: CoreService) {
        val sounds = AndroidSounds(scope) { AppLog.warning(it) }
        val learning = Learning(scope, SinceBoot, { operation, input -> core.call(operation, input) }, { core.dictionary.reload() }) { AppLog.info(it) }
        val findField = {
            // A Ditado starts, and its text may go to the same field.
            learning.onDitado()
            originField()
        }
        val platform = AndroidDictation(this, core::hasKey, core.groqKey::onRefused, findField, clipboard, core.options::hasSounds, sounds)
        val dictation = Dictation(scope, platform, core.recorder, core.speechToText, SinceBoot) { AppLog.info(it) }
        this.dictation = dictation
        this.core = core
        this.learning = learning
        refreshFab()
        scope.launch { core.fabHeight.current.collect { resting?.onHeight(it) } }
        scope.launch {
            dictation.widget.collect { widget ->
                window?.show(widget)
                fabState.value = when (widget) {
                    is Widget.Shown -> widget.at
                    is Widget.Hidden -> Fab.Hidden(widget.reason)
                }
            }
        }
        scope.launch {
            try {
                dictation.progress.collect { core.show(it) }
            } finally {
                core.show(WidgetState.Fab)
            }
        }
        scope.launch { dictation.wave.collect { window?.showWave(it) } }
    }

    /** The field where the user is now, for a Ditado that starts. */
    private fun originField(): OriginField? {
        val node = fieldInFocus() ?: return null
        val origin = inputFocus(node)
        val hasFocus = { fieldInFocus()?.let(::inputFocus)?.isStillIn(origin) == true }
        val field = NodeField(
            node,
            clipboard,
            hasFocus,
            editorInputType = { editorInputType(node) },
        ) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null else editor(node)?.currentInputConnection
        }
        return object : OriginField {
            override fun isSecret() = field.secret()

            override suspend fun insert(text: String): Boolean {
                // Also another try of an older Ditado, which starts without looking for the field.
                learning?.onDitado()
                val insertion = insertIn(node, field, text) ?: return false
                learning?.start(text, insertion.textBefore, NodeObservation(node, packageName, hasFocus) { editorInfo(node) })
                return true
            }
        }
    }

    private fun inputFocus(node: AccessibilityNodeInfo) =
        InputFocus(node, node.isEditable, inputs.takeIf { editorInputType(node) != null })

    /** Null when the text did not go in. */
    private suspend fun insertIn(node: AccessibilityNodeInfo, field: NodeField, text: String): Insertion? {
        follower?.forget()
        val result = insert(text, field)
        if (result == null) {
            AppLog.info("The insertion stopped: the field is secret")
            return null
        }
        val attempt = InsertionAttempt(node.packageName?.toString().orEmpty(), System.currentTimeMillis(), result)
        AppLog.info("$attempt")
        follower?.follow(attempt, field) { focusedAt(node) }
        return result.takeIf { it.wentIn }
    }

    companion object {
        /** Also counts while the phone sleeps: the limit of Groq goes on. */
        private val SinceBoot = object : AbstractLongTimeSource(DurationUnit.NANOSECONDS) {
            override fun read() = SystemClock.elapsedRealtimeNanos()
        }

        private val SERVICE_OFF = Fab.Hidden(Fab.Reason.SERVICE_OFF)

        private val enabledState = MutableStateFlow(false)
        private val fabState = MutableStateFlow<Fab>(SERVICE_OFF)

        /** Whether the user has the Accessibility Service on. */
        val enabled: StateFlow<Boolean> = enabledState.asStateFlow()

        /** Whether the FAB, or the Widget in its place, shows now, and why not. */
        val fab: StateFlow<Fab> = fabState.asStateFlow()
    }
}
