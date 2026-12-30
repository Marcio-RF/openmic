package io.github.marciorf.openmic.widget

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.annotation.ColorRes
import androidx.annotation.DimenRes
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.field.RestingFab

/**
 * The layout of the Widget: variant B of the prototype, as in the Windows app.
 * The ✕ and the ✓ are always at the same sides of the circle.
 */
// `onFinger` calls performClick, but the lint only looks inside the listener.
@SuppressLint("ViewConstructor", "RtlHardcoded", "ClickableViewAccessibility")
class WidgetView(
    context: Context,
    private val fab: RestingFab,
    onTouch: () -> Unit,
    onFinish: () -> Unit,
    onCancel: () -> Unit,
) : FrameLayout(context) {
    private val fabSize = pixels(R.dimen.fab_size)
    private val buttonSize = pixels(R.dimen.widget_button)
    private val circleSize = pixels(R.dimen.widget_circle)
    private val gap = pixels(R.dimen.widget_balloon_gap)

    private val circle = CircleView(context).apply {
        setOnClickListener { onTouch() }
        setOnTouchListener { circle, event -> onFinger(circle, event) }
    }

    /** Whether [fab] gets what the finger does, until it goes up. */
    private var isForFab = false
    private var isAtRest = false

    /**
     * The FAB is over the edge where Android has the gesture of going back. A
     * finger that moves to the side there would close the keyboard.
     */
    private val withoutBackGesture = listOf(Rect(0, 0, fabSize, fabSize))
    private val cancel = button(R.drawable.ic_cancel, R.color.widget_surface, onCancel)
    private val finish = button(R.drawable.ic_check, R.color.widget_wave, onFinish).apply {
        setColorFilter(context.getColor(R.color.widget_on_wave))
    }
    private val balloon = TextView(context).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTextColor(context.getColor(android.R.color.white))
        gravity = Gravity.CENTER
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

    /** Gives what the window has to have room for. */
    fun show(state: WidgetState, widest: Int): Content {
        val recording = state == WidgetState.Recording || state is WidgetState.Ending
        isAtRest = state == WidgetState.Fab
        // A Ditado can start without the finger: TalkBack has its own touch.
        if (!isAtRest) fab.onCancel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            circle.systemGestureExclusionRects = if (isAtRest) withoutBackGesture else emptyList()
        }
        circle.show(state)
        circle.isClickable = state !is WidgetState.Processing
        circle.accessibilityLiveRegion =
            if (state == WidgetState.Fab || state is WidgetState.Told) ACCESSIBILITY_LIVE_REGION_NONE else ACCESSIBILITY_LIVE_REGION_POLITE
        val description = context.getString(state.description)
        // Setting it again would say it again each second of the countdown.
        if (circle.contentDescription != description) circle.contentDescription = description
        cancel.contentDescription = context.getString(R.string.widget_cancel)
        finish.contentDescription = context.getString(R.string.widget_finish)
        cancel.visible(recording || (state is WidgetState.Processing && state.canCancel))
        finish.visible(recording)
        balloon.visible(state is WidgetState.Told)
        return when (state) {
            WidgetState.Fab -> {
                circle.layoutParams = LayoutParams(fabSize, fabSize)
                Content(fabSize, fabSize, circleY = fabSize / 2)
            }
            is WidgetState.Told -> {
                balloon.setText(state.notice.text)
                balloon.maxWidth = minOf(widest, pixels(R.dimen.widget_balloon_width))
                balloon.layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.RIGHT)
                circle.layoutParams = LayoutParams(fabSize, fabSize, Gravity.BOTTOM or Gravity.RIGHT)
                balloon.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
                val above = balloon.measuredHeight + gap
                Content(maxOf(balloon.measuredWidth, fabSize), above + fabSize, circleY = above + fabSize / 2)
            }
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

    fun showWave(levels: List<Float>) = circle.showWave(levels)

    /** At rest, the FAB can be dragged. In the other states, Android tells what is a click. */
    private fun onFinger(circle: View, event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) isForFab = isAtRest
        if (!isForFab) return false
        // Points of the screen, and not of the window, which moves.
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> fab.onDown(event.rawX, event.rawY)
            MotionEvent.ACTION_MOVE -> fab.onMove(event.rawX, event.rawY)
            MotionEvent.ACTION_UP -> if (fab.onUp(event.rawX, event.rawY)) circle.performClick()
            // With a second finger, the points could jump from one to the other.
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> fab.onCancel()
        }
        return true
    }

    private fun View.visible(shown: Boolean) {
        visibility = if (shown) VISIBLE else GONE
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
        // A touch on the circle of a notice starts another Ditado.
        WidgetState.Fab, is WidgetState.Told -> R.string.fab_idle
        WidgetState.Recording -> R.string.widget_recording
        is WidgetState.Ending -> R.string.widget_ending
        is WidgetState.Processing -> R.string.widget_processing
        WidgetState.Done -> R.string.widget_done
    }

private val Notice.text: Int
    @StringRes get() = when (this) {
        Notice.NOTHING_HEARD -> R.string.dictation_nothing_heard
    }
