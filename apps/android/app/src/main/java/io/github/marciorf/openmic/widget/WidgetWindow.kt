package io.github.marciorf.openmic.widget

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.RestingFab
import io.github.marciorf.openmic.inAppLanguage

/**
 * The window of the Widget, in any state. An accessibility overlay needs no
 * permission to draw over other apps, and it never takes the focus from the
 * field nor closes the keyboard.
 */
class WidgetWindow(
    private val service: AccessibilityService,
    fab: RestingFab,
    onTouch: () -> Unit,
    onFinish: () -> Unit,
    onCancel: () -> Unit,
    onAct: () -> Unit,
    onDiscard: () -> Unit,
) {
    private val fabSize = service.resources.getDimensionPixelSize(R.dimen.fab_size)
    private val margin = service.resources.getDimensionPixelSize(R.dimen.fab_margin)

    private val windows = service.getSystemService(WindowManager::class.java)
    private val view = WidgetView(service, fab, onTouch, onFinish, onCancel, onAct, onDiscard)
    private var shown: Widget.Shown? = null

    /** The one that [shown] got its place for. */
    private var screenOfPlace: Bounds? = null

    fun show(widget: Widget) {
        if (widget == shown) return
        when (widget) {
            is Widget.Hidden -> if (shown != null) windows.removeView(view)
            is Widget.Shown -> put(widget)
        }
        shown = widget as? Widget.Shown
    }

    /** The screen turned, or the language or the size of the text changed. */
    fun showAgain() {
        shown?.let { put(it, isChanged = true) }
    }

    private fun put(widget: Widget.Shown, isChanged: Boolean = false) {
        val screen = screen()
        if (widget.at != shown?.at) screenOfPlace = screen
        val at = widget.at.turned(from = screenOfPlace ?: screen, to = screen, fabSize)
        // Not in each step of a drag: it asks Android.
        if (widget.state != shown?.state || isChanged) view.texts = service.inAppLanguage()
        val content = view.show(widget.copy(at = at), screen, margin)
        val params = params(content, at.placeOf(content, fabSize, screen))
        if (shown == null) windows.addView(view, params) else windows.updateViewLayout(view, params)
    }

    fun showWave(levels: List<Float>) = view.showWave(levels)

    /** Without the status bar, which would cover the Widget. */
    fun screen(): Bounds {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            val metrics = service.resources.displayMetrics
            return Bounds(0, statusBarHeight(), metrics.widthPixels, metrics.heightPixels)
        }
        val metrics = windows.maximumWindowMetrics
        val top = metrics.windowInsets.getInsets(WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()).top
        return metrics.bounds.let { Bounds(it.left, it.top + top, it.right, it.bottom) }
    }

    /** Android only tells it to a window that is under the bar. */
    @SuppressLint("DiscouragedApi", "InternalInsetResource")
    private fun statusBarHeight(): Int {
        val id = service.resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (id == 0) 0 else service.resources.getDimensionPixelSize(id)
    }

    private fun params(content: Content, corner: Corner) = LayoutParams(
        content.width,
        content.height,
        corner.x,
        corner.y,
        LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN or LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT,
    ).apply {
        // Together with the flags, x and y count from the corner of the
        // screen, as the bounds of the keyboard do.
        @Suppress("RtlHardcoded")
        gravity = Gravity.TOP or Gravity.LEFT
        // Without this, Android slides the window when its size changes.
        windowAnimations = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fitInsetsTypes = 0
            layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
    }
}
