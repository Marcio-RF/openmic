package io.github.marciorf.openmic.widget

import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab

/** What the Widget shows. The same states as `WidgetState` in `session.rs`, of the Windows app. */
sealed interface WidgetState {
    /** At rest, for the user to touch. */
    data object Fab : WidgetState

    data object Recording : WidgetState

    /** The last seconds of the longest recording. */
    data class Ending(val secondsLeft: Int) : WidgetState

    data class Processing(
        /** Whether the ✕ would do something. Too late, it is not there. */
        val canCancel: Boolean,
    ) : WidgetState

    /** The text is in the field. */
    data object Done : WidgetState

    /** It goes away by itself. */
    data class Told(val notice: Notice) : WidgetState
}

/** How many of the last levels of the audio the wave shows. */
const val WAVE_LEVELS = 3

/** Something that the user has to know, but not to act on. */
enum class Notice {
    /** The recording was too short, or had no voice. */
    NOTHING_HEARD,
}

/** The Widget on the screen. */
sealed interface Widget {
    data class Shown(
        /** Where the FAB is, or would be. The only place that says at what height the Widget shows. */
        val at: Fab.Shown,
        val state: WidgetState,
    ) : Widget

    data class Hidden(val reason: Fab.Reason) : Widget
}

/** What the window of the Widget has in a state, in pixels. */
data class Content(
    val width: Int,
    val height: Int,
    /** From the top of the content to the center of its circle. */
    val circleY: Int,
    /** How far to the right of the FAB it goes. */
    val overhang: Int = 0,
)

/** The top left corner of a window. */
data class Corner(val x: Int, val y: Int)

/** Puts the circle at the height of the FAB, and all of the [content] inside the [screen], which wins. */
fun Fab.Shown.placeOf(content: Content, fabSize: Int, screen: Bounds): Corner = Corner(
    x = minOf(x + fabSize + content.overhang, screen.right).minus(content.width).coerceAtLeast(screen.left),
    y = (y + fabSize / 2 - content.circleY).coerceAtMost(screen.bottom - content.height).coerceAtLeast(screen.top),
)
