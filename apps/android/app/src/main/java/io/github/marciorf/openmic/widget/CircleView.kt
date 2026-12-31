package io.github.marciorf.openmic.widget

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.os.SystemClock
import android.view.View
import androidx.annotation.ColorRes
import androidx.annotation.DimenRes
import androidx.annotation.DrawableRes
import io.github.marciorf.openmic.R
import java.util.Locale
import kotlin.math.abs

/** The circle of the Widget, with what each state has inside and around it. */
class CircleView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var state: WidgetState = WidgetState.Fab

    /** From the newest on. */
    private var levels = List(WAVE_LEVELS) { 0f }

    /** What is on the screen, on the way to [levels]. */
    private val drawn = FloatArray(WAVE_LEVELS)

    private val mic = icon(R.drawable.ic_mic)
    private val micOff = icon(R.drawable.ic_mic_off)
    private val check = icon(R.drawable.ic_check)
    private val clipboard = icon(R.drawable.ic_clipboard)
    private val info = icon(R.drawable.ic_info)
    private val lock = icon(R.drawable.ic_lock)

    /** All the radiuses are in pixels. */
    private val fabRadius get() = radius(R.dimen.fab_size)
    private val discRadius get() = radius(R.dimen.widget_disc)

    /** Of the pulse, with the loudest voice. */
    private val pulseRadius get() = radius(R.dimen.widget_circle)

    /** False when the user turned the animations of the device off. */
    private val moves get() = ValueAnimator.areAnimatorsEnabled()

    fun show(state: WidgetState) {
        this.state = state
        invalidate()
    }

    fun showWave(levels: List<Float>) {
        this.levels = levels
        if (state == WidgetState.Recording) invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        when (val state = state) {
            WidgetState.Fab -> {
                canvas.drawCircle(fabRadius, R.color.widget_surface)
                canvas.drawIcon(mic, 28f, R.color.widget_wave)
            }
            WidgetState.Recording -> {
                val settled = followWave()
                val quiet = discRadius + dp(2f)
                canvas.drawDisc(quiet + drawn[0] * (pulseRadius - quiet), R.color.widget_pulse)
                canvas.drawCircle(discRadius, R.color.widget_surface)
                canvas.drawWave()
                if (!settled) postInvalidateOnAnimation()
            }
            is WidgetState.Ending -> {
                canvas.drawCircle(discRadius, R.color.widget_surface, R.color.widget_ending, edgeWidth = 2f)
                canvas.drawCountdown(state.secondsLeft)
            }
            is WidgetState.Processing -> {
                canvas.drawCircle(discRadius, R.color.widget_surface)
                canvas.drawIcon(mic, 28f, android.R.color.white)
                canvas.drawSpinner()
                postInvalidateOnAnimation()
            }
            WidgetState.Done -> {
                canvas.drawCircle(discRadius, R.color.widget_done)
                canvas.drawIcon(check, 30f, android.R.color.white)
            }
            is WidgetState.Told -> {
                canvas.drawCircle(dp(23f), R.color.widget_surface)
                canvas.drawIcon(state.notice.icon, 24f, android.R.color.white)
            }
            is WidgetState.Failed -> {
                canvas.drawCircle(dp(23f), R.color.widget_error)
                canvas.drawText("!", 22f, android.R.color.white)
            }
        }
    }

    /** Moves a part of the way in each frame. True when it is there. */
    private fun followWave(): Boolean {
        var settled = true
        for (index in drawn.indices) {
            val missing = levels[index] - drawn[index]
            if (abs(missing) < 0.01f) {
                drawn[index] = levels[index]
            } else {
                drawn[index] += missing * 0.35f
                settled = false
            }
        }
        return settled
    }

    /** The newest level is in the middle, and moves to both sides. */
    private fun Canvas.drawWave() {
        paint.style = Paint.Style.FILL
        paint.color = context.getColor(R.color.widget_wave)
        for (bar in 1 - WAVE_LEVELS until WAVE_LEVELS) {
            val x = width / 2f + dp(8f) * bar
            val half = dp(5f + 25 * drawn[abs(bar)]) / 2
            drawRoundRect(x - dp(2f), height / 2f - half, x + dp(2f), height / 2f + half, dp(2f), dp(2f), paint)
        }
    }

    /** Such as `0:30`. */
    private fun Canvas.drawCountdown(seconds: Int) =
        drawText(String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60), 19f, R.color.widget_ending)

    /** In the middle. The [size] is in dp and does not follow that of the text of the device, or it would not fit. */
    private fun Canvas.drawText(text: String, size: Float, @ColorRes color: Int) {
        paint.style = Paint.Style.FILL
        paint.color = context.getColor(color)
        paint.typeface = Typeface.DEFAULT_BOLD
        paint.fontFeatureSettings = "tnum"
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = dp(size)
        drawText(text, width / 2f, height / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    }

    private fun Canvas.drawSpinner() {
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = dp(3f)
        val radius = dp(36f)
        paint.color = context.getColor(R.color.widget_ring)
        drawCircle(width / 2f, height / 2f, radius, paint)
        paint.color = context.getColor(R.color.widget_wave)
        val turnMs = if (moves) 800 else 3_000
        val angle = SystemClock.uptimeMillis() % turnMs * 360f / turnMs
        drawArc(width / 2f - radius, height / 2f - radius, width / 2f + radius, height / 2f + radius, angle, 90f, false, paint)
    }

    private fun Canvas.drawDisc(radius: Float, @ColorRes color: Int) {
        paint.style = Paint.Style.FILL
        paint.color = context.getColor(color)
        drawCircle(width / 2f, height / 2f, radius, paint)
    }

    /** The edge is inside of the [radius]. Its width is in dp. */
    private fun Canvas.drawCircle(radius: Float, @ColorRes color: Int, @ColorRes edge: Int = R.color.widget_edge, edgeWidth: Float = 1f) {
        drawDisc(radius, color)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = dp(edgeWidth)
        paint.color = context.getColor(edge)
        drawCircle(width / 2f, height / 2f, radius - dp(edgeWidth) / 2, paint)
    }

    private fun Canvas.drawIcon(icon: Drawable, size: Float, @ColorRes color: Int) {
        val half = (dp(size) / 2).toInt()
        icon.setTint(context.getColor(color))
        icon.setBounds(width / 2 - half, height / 2 - half, width / 2 + half, height / 2 + half)
        icon.draw(this)
    }

    private val Notice.icon: Drawable
        get() = when (this) {
            Notice.COPIED, Notice.COPIED_WITHOUT_CLEANUP -> clipboard
            Notice.PASSWORD_FIELD -> lock
            Notice.NOTHING_HEARD -> micOff
            Notice.END_MISSING, Notice.INSERTED_WITHOUT_CLEANUP, Notice.CLEANUP_UNAVAILABLE -> info
        }

    private fun icon(@DrawableRes icon: Int): Drawable = checkNotNull(context.getDrawable(icon)).mutate()

    private fun radius(@DimenRes size: Int) = resources.getDimension(size) / 2

    private fun dp(size: Float) = size * resources.displayMetrics.density
}
