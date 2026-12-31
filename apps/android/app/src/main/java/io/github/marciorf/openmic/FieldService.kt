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
import io.github.marciorf.openmic.diagnostics.InsertionAttempt
import io.github.marciorf.openmic.dictation.AndroidDictation
import io.github.marciorf.openmic.dictation.AndroidSounds
import io.github.marciorf.openmic.dictation.Dictation
import io.github.marciorf.openmic.dictation.OriginField
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.InputFocus
import io.github.marciorf.openmic.field.NodeField
import io.github.marciorf.openmic.field.RestingFab
import io.github.marciorf.openmic.field.TextClipboard
import io.github.marciorf.openmic.field.focusedFieldInside
import io.github.marciorf.openmic.field.insert
import io.github.marciorf.openmic.field.isFocusedField
import io.github.marciorf.openmic.field.toFocusedField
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
 * puts the text of a Ditado in the field in focus. The decisions are in the
 * packages `field`, `dictation` and `widget`; this class only connects them to
 * Android.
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

    /** The field of the last insertion, while the dev variant follows its changes. */
    private var followed: Pair<AccessibilityNodeInfo, NodeField>? = null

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
        scope.cancel()
        dictation = null
        core = null
        unbindService(connection)
        window?.show(Widget.Hidden(Fab.Reason.SERVICE_OFF))
        window = null
        resting = null
        logged = SERVICE_OFF
        fabState.value = SERVICE_OFF
        followed = null
        lastFocused = null
        // It has the text of a field, and nothing follows that field anymore.
        attemptState.value = null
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
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED) return follow()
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

    private fun editorInputType(node: AccessibilityNodeInfo): Int? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        return editor(node)?.currentInputEditorInfo?.inputType
    }

    /** The input of the app of [node], and not one that another app left behind. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun editor(node: AccessibilityNodeInfo): InputMethod? = inputMethod?.takeIf {
        it.currentInputStarted && it.currentInputEditorInfo?.packageName == node.packageName?.toString()
    }

    private fun connectDictation(core: CoreService) {
        val sounds = AndroidSounds(scope) { AppLog.warning(it) }
        val platform = AndroidDictation(this, core::hasKey, core.groqKey::onRefused, ::originField, clipboard, core::hasSounds, sounds)
        val dictation = Dictation(scope, platform, core.recorder, core.speechToText, SinceBoot) { AppLog.info(it) }
        this.dictation = dictation
        this.core = core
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
        val field = NodeField(
            node,
            clipboard,
            hasFocus = { fieldInFocus()?.let(::inputFocus)?.isStillIn(origin) == true },
            editorInputType = { editorInputType(node) },
        ) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null else editor(node)?.currentInputConnection
        }
        return object : OriginField {
            override fun isSecret() = field.secret()

            override suspend fun insert(text: String) = insertIn(node, field, text)
        }
    }

    private fun inputFocus(node: AccessibilityNodeInfo) =
        InputFocus(node, node.isEditable, inputs.takeIf { editorInputType(node) != null })

    /** False when the text did not go in. */
    private suspend fun insertIn(node: AccessibilityNodeInfo, field: NodeField, text: String): Boolean {
        followed = null
        attemptState.value = null
        val result = insert(text, field)
        if (result == null) {
            AppLog.info("The insertion stopped: the field is secret")
            return false
        }
        val attempt = InsertionAttempt(node.packageName?.toString().orEmpty(), System.currentTimeMillis(), result)
        AppLog.info("$attempt")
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
        /** Also counts while the phone sleeps: the limit of Groq goes on. */
        private val SinceBoot = object : AbstractLongTimeSource(DurationUnit.NANOSECONDS) {
            override fun read() = SystemClock.elapsedRealtimeNanos()
        }

        private val SERVICE_OFF = Fab.Hidden(Fab.Reason.SERVICE_OFF)

        private val enabledState = MutableStateFlow(false)
        private val fabState = MutableStateFlow<Fab>(SERVICE_OFF)
        private val attemptState = MutableStateFlow<InsertionAttempt?>(null)

        /** Whether the user has the Accessibility Service on. */
        val enabled: StateFlow<Boolean> = enabledState.asStateFlow()

        /** Whether the FAB, or the Widget in its place, shows now, and why not. */
        val fab: StateFlow<Fab> = fabState.asStateFlow()

        /** The last insertion, in the dev variant. It stays only in memory and while the service is on, because it has the text of a field. */
        val lastAttempt: StateFlow<InsertionAttempt?> = attemptState.asStateFlow()
    }
}
