package io.github.marciorf.openmic.widget

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.graphics.Region
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.os.Build
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.ColorRes
import androidx.annotation.DimenRes
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.RestingFab

/**
 * The layout of the Widget: variant B of the prototype, as in the Windows app.
 * The ✕ and the ✓ are always at the same sides of the circle.
 */
@SuppressLint("ViewConstructor", "RtlHardcoded")
class WidgetView(
    context: Context,
    private val fab: RestingFab,
    onTouch: () -> Unit,
    onFinish: () -> Unit,
    onCancel: () -> Unit,
    onAct: () -> Unit,
    onDiscard: () -> Unit,
) : FrameLayout(context) {
    private val fabSize = pixels(R.dimen.fab_size)
    private val buttonSize = pixels(R.dimen.widget_button)
    private val circleSize = pixels(R.dimen.widget_circle)
    private val gap = pixels(R.dimen.widget_balloon_gap)

    // `onFinger` calls performClick, but the lint only looks inside the listener.
    @SuppressLint("ClickableViewAccessibility")
    private val circle = CircleView(context).apply {
        setOnClickListener { onTouch() }
        setOnTouchListener { circle, event -> onFinger(circle, event) }
    }

    /** Has the texts in the language of the app. The other resources come from the [context]. */
    var texts: Context = context

    /** Whether [fab] gets what the finger does, until it goes up. */
    private var isForFab = false

    /**
     * The FAB is over the edge where Android has the gesture of going back. A
     * finger that moves to the side there would close the keyboard.
     */
    private val withoutBackGesture = listOf(Rect(0, 0, fabSize, fabSize))
    private val cancel = button(R.drawable.ic_cancel, R.color.widget_surface, onCancel)
    private val finish = button(R.drawable.ic_check, R.color.widget_wave, onFinish).apply {
        setColorFilter(context.getColor(R.color.widget_on_wave))
    }
    private val title = text()

    /** A second line, only when there is more to say. */
    private val detail = text()
    private val act = action(R.color.widget_wave, R.color.widget_on_wave, onAct).apply { typeface = Typeface.DEFAULT_BOLD }
    private val discard = action(R.color.widget_surface, android.R.color.white, onDiscard)
    private val actions = LinearLayout(context).apply {
        gravity = Gravity.CENTER
        addView(act)
        addView(discard)
    }
    private val balloon = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        addView(title)
        addView(detail)
        addView(actions)
        setPadding(dp(12), dp(8), dp(12), dp(8))
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(context.getColor(R.color.widget_surface))
            setStroke(dp(1), context.getColor(R.color.widget_edge))
        }
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }

    init {
        addView(balloon)
        addView(circle)
        addView(cancel, LayoutParams(buttonSize, buttonSize, Gravity.LEFT or Gravity.CENTER_VERTICAL))
        addView(finish, LayoutParams(buttonSize, buttonSize, Gravity.RIGHT or Gravity.CENTER_VERTICAL))
    }

    /** Gives what the window has to have room for. The [margin] is to the sides of the [screen]. */
    fun show(widget: Widget.Shown, screen: Bounds, margin: Int): Content {
        val state = widget.state
        val isAtRest = state == WidgetState.Fab
        fab.isAtRest = isAtRest
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            circle.systemGestureExclusionRects = if (isAtRest) withoutBackGesture else emptyList()
        }
        circle.show(state)
        circle.isClickable = state !is WidgetState.Processing
        val hasBalloon = state is WidgetState.Told || state is WidgetState.Failed
        circle.accessibilityLiveRegion =
            if (isAtRest || hasBalloon) ACCESSIBILITY_LIVE_REGION_NONE else ACCESSIBILITY_LIVE_REGION_POLITE
        val description = texts.getString(state.description)
        // While the Ditado goes on they keep their places: the second of two quick
        // touches must not fall on the app below.
        val hidden = if (state is WidgetState.Processing) INVISIBLE else GONE
        // Setting it again would say it again each second of the countdown.
        if (circle.contentDescription != description) circle.contentDescription = description
        cancel.contentDescription = texts.getString(R.string.widget_cancel)
        finish.contentDescription = texts.getString(R.string.widget_finish)
        cancel.visible(state.isRecording || (state is WidgetState.Processing && state.canCancel), otherwise = hidden)
        finish.visible(state.isRecording, otherwise = hidden)
        balloon.visible(hasBalloon)
        return when (state) {
            WidgetState.Fab -> {
                circle.layoutParams = LayoutParams(fabSize, fabSize)
                Content(fabSize, fabSize, circleY = fabSize / 2)
            }
            is WidgetState.Told -> showBalloon(widget.at, screen, margin) { tell(texts.getString(state.notice.text)) }
            is WidgetState.Failed -> showBalloon(widget.at, screen, margin) { tell(state.problem) }
            // The circle stays in its place until the end, also without the ✓:
            // a second touch on it must not fall on the ✕.
            else -> {
                circle.layoutParams = LayoutParams(circleSize, circleSize, Gravity.CENTER)
                Content(
                    2 * buttonSize + circleSize,
                    circleSize,
                    circleY = circleSize / 2,
                    overhang = pixels(R.dimen.widget_button_edge),
                )
            }
        }
    }

    private fun tell(text: String, detail: String? = null, action: Int? = null) {
        title.text = text
        title.typeface = Typeface.DEFAULT
        this.detail.text = detail
        this.detail.visible(detail != null)
        action?.let { act.text = texts.getString(it) }
        act.visible(action != null)
        actions.visible(false)
    }

    private fun tell(problem: Problem) {
        val minutes = (problem as? Problem.RateLimited)?.minutes
        tell(
            texts.getString(problem.text),
            minutes?.let { texts.getString(R.string.dictation_back_in, it) },
            problem.action?.text,
        )
        title.typeface = Typeface.DEFAULT_BOLD
        discard.text = texts.getString(R.string.dictation_discard)
        actions.visible(true)
    }

    private fun showBalloon(at: Fab.Shown, screen: Bounds, margin: Int, fill: () -> Unit): Content {
        fill()
        // The user may have changed the size of the text since the last one.
        for (part in listOf(title, detail, act, discard)) part.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        // It may have to be beside the circle.
        val room = screen.right - screen.left - 2 * margin - gap - fabSize
        val widest = minOf(room, pixels(R.dimen.widget_balloon_width))
        val content = at.withBalloon(widest, room, gap, fabSize, screen, ::measureBalloon)
        balloon.layoutParams = LayoutParams(
            LayoutParams.WRAP_CONTENT,
            LayoutParams.WRAP_CONTENT,
            Gravity.TOP or if (content.isBeside) Gravity.LEFT else Gravity.RIGHT,
        )
        circle.layoutParams = LayoutParams(fabSize, fabSize, Gravity.TOP or Gravity.RIGHT).apply { topMargin = content.circleY - fabSize / 2 }
        return content
    }

    private fun measureBalloon(widest: Int): Size {
        val inside = widest - balloon.paddingLeft - balloon.paddingRight
        title.maxWidth = inside
        detail.maxWidth = inside
        actions.orientation = LinearLayout.HORIZONTAL
        actions.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
        // With a large text, one over the other.
        if (actions.measuredWidth > inside) actions.orientation = LinearLayout.VERTICAL
        balloon.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
        return Size(balloon.measuredWidth, balloon.measuredHeight)
    }

    /** Where the window takes a touch: the rest of it is transparent, and the app below gets it. */
    private var touchable = Region()

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        // Before, all of the window takes them.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val now = shownParts()
        if (now == touchable) return
        touchable = now
        rootSurfaceControl?.setTouchableRegion(now)
    }

    private fun shownParts() = Region().apply {
        for (part in listOf(balloon, circle, cancel, finish)) {
            if (part.visibility != GONE) op(part.left, part.top, part.right, part.bottom, Region.Op.UNION)
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        // The next window does not know it.
        touchable = Region()
    }

    fun showWave(levels: List<Float>) = circle.showWave(levels)

    /** At rest, the FAB can be dragged. In the other states, Android tells what is a click. */
    private fun onFinger(circle: View, event: MotionEvent): Boolean {
        // Points of the screen, and not of the window, which moves.
        if (event.actionMasked == MotionEvent.ACTION_DOWN) isForFab = fab.onDown(event.rawX, event.rawY)
        if (!isForFab) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_MOVE -> fab.onMove(event.rawX, event.rawY)
            MotionEvent.ACTION_UP -> if (fab.onUp(event.rawX, event.rawY)) circle.performClick()
            // With a second finger, the points could jump from one to the other.
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> fab.onCancel()
        }
        return true
    }

    private fun View.visible(shown: Boolean, otherwise: Int = GONE) {
        visibility = if (shown) VISIBLE else otherwise
    }

    private fun text() = TextView(context).apply {
        setTextColor(context.getColor(android.R.color.white))
        gravity = Gravity.CENTER
    }

    /** A button of the balloon, with more room for the finger than it shows. */
    private fun action(@ColorRes color: Int, @ColorRes textColor: Int, onClick: () -> Unit) = Button(context).apply {
        val shape = GradientDrawable().apply {
            cornerRadius = dp(8).toFloat()
            setColor(context.getColor(color))
            setStroke(dp(1), context.getColor(R.color.widget_edge))
        }
        background = InsetDrawable(shape, dp(4), dp(6), dp(4), dp(6))
        stateListAnimator = null
        setPadding(dp(16), dp(6), dp(16), dp(6))
        minWidth = 0
        minimumWidth = 0
        minHeight = pixels(R.dimen.widget_button)
        isAllCaps = false
        setTextColor(context.getColor(textColor))
        setOnClickListener { onClick() }
    }

    private fun button(@DrawableRes icon: Int, @ColorRes color: Int, onClick: () -> Unit) = ImageView(context).apply {
        val round = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(context.getColor(color))
            setStroke(dp(1), context.getColor(R.color.widget_edge))
        }
        background = InsetDrawable(round, pixels(R.dimen.widget_button_edge))
        // After the background, which has a padding of its own.
        val padding = pixels(R.dimen.widget_button_padding)
        setPadding(padding, padding, padding, padding)
        setImageResource(icon)
        setOnClickListener { onClick() }
    }

    private fun pixels(@DimenRes size: Int) = resources.getDimensionPixelSize(size)

    private fun dp(size: Int) = (size * resources.displayMetrics.density).toInt()
}

private val WidgetState.description: Int
    @StringRes get() = when (this) {
        // A touch on the circle of a notice, or of an error, starts another Ditado.
        WidgetState.Fab, is WidgetState.Told, is WidgetState.Failed -> R.string.fab_idle
        WidgetState.Recording -> R.string.widget_recording
        is WidgetState.Ending -> R.string.widget_ending
        is WidgetState.Processing -> R.string.widget_processing
        WidgetState.Done -> R.string.widget_done
    }

private val Notice.text: Int
    @StringRes get() = when (this) {
        Notice.COPIED -> R.string.dictation_copied
        Notice.COPIED_WITHOUT_CLEANUP -> R.string.dictation_copied_without_cleanup
        Notice.END_MISSING -> R.string.dictation_end_missing
        Notice.PASSWORD_FIELD -> R.string.dictation_password_field
        Notice.NOTHING_HEARD -> R.string.dictation_nothing_heard
        Notice.INSERTED_WITHOUT_CLEANUP -> R.string.dictation_inserted_without_cleanup
        Notice.CLEANUP_UNAVAILABLE -> R.string.dictation_cleanup_unavailable
    }

private val Problem.text: Int
    @StringRes get() = when (this) {
        Problem.NoConnection -> R.string.dictation_no_connection
        is Problem.RateLimited -> R.string.dictation_rate_limited
        is Problem.KeyRefused -> R.string.dictation_key_refused
        Problem.Unavailable -> R.string.dictation_unavailable
        Problem.TextLost -> R.string.dictation_text_lost
        Problem.Microphone -> R.string.dictation_microphone
        Problem.RecordingFailed -> R.string.dictation_recording_failed
    }

private val Problem.Action.text: Int
    @StringRes get() = when (this) {
        Problem.Action.RETRY -> R.string.dictation_retry
        Problem.Action.OPEN_KEY_SETTINGS -> R.string.dictation_open_settings
        Problem.Action.OPEN_MICROPHONE_SETTINGS -> R.string.dictation_open_permissions
    }
