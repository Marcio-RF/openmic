package io.github.marciorf.openmic.field

import android.accessibilityservice.AccessibilityService
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.widget.ImageView
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.dictation.DictationState

/**
 * The window of the FAB. An accessibility overlay needs no permission to
 * draw over other apps, and it never takes the focus from the field.
 */
class FabWindow(private val service: AccessibilityService, onClick: () -> Unit) {
    val size = service.resources.getDimensionPixelSize(R.dimen.fab_size)
    val margin = service.resources.getDimensionPixelSize(R.dimen.fab_margin)

    private val windows = service.getSystemService(WindowManager::class.java)
    private var shown: Fab.Shown? = null

    private val circle = GradientDrawable().apply { shape = GradientDrawable.OVAL }
    private val view = ImageView(service).apply {
        val padding = service.resources.getDimensionPixelSize(R.dimen.fab_padding)
        setPadding(padding, padding, padding, padding)
        setImageResource(R.drawable.ic_mic)
        background = circle
        setOnClickListener { onClick() }
    }

    init {
        show(DictationState.IDLE)
    }

    /** Until the Widget comes, the color and the description of the FAB say what the Ditado does. */
    fun show(dictation: DictationState) {
        val recording = dictation == DictationState.RECORDING
        circle.setColor(service.getColor(if (recording) R.color.fab_recording else R.color.icon_background))
        view.alpha = if (dictation == DictationState.PROCESSING) 0.5f else 1f
        view.contentDescription = service.getString(
            when (dictation) {
                DictationState.IDLE, DictationState.STARTING -> R.string.fab_idle
                DictationState.RECORDING -> R.string.fab_recording
                DictationState.PROCESSING -> R.string.fab_processing
            },
        )
    }

    fun update(fab: Fab) {
        if (fab == shown) return
        when (fab) {
            is Fab.Hidden -> if (shown != null) windows.removeView(view)
            is Fab.Shown -> if (shown == null) windows.addView(view, params(fab)) else windows.updateViewLayout(view, params(fab))
        }
        shown = fab as? Fab.Shown
    }

    private fun params(fab: Fab.Shown) = LayoutParams(
        size,
        size,
        fab.x,
        fab.y,
        LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN or LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT,
    ).apply {
        // Together with the flags, x and y count from the corner of the
        // screen, as the bounds of the keyboard do.
        @Suppress("RtlHardcoded")
        gravity = Gravity.TOP or Gravity.LEFT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fitInsetsTypes = 0
            layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
    }
}
