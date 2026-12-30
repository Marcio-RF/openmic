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

    /** It stays until the user does something about it. */
    data class Failed(val problem: Problem) : WidgetState
}

/** Whether the microphone is on. */
val WidgetState.isRecording get() = this == WidgetState.Recording || this is WidgetState.Ending

/** How many of the last levels of the audio the wave shows. */
const val WAVE_LEVELS = 3

/** Something that the user has to know, but not to act on. */
enum class Notice {
    /** The text is in the clipboard, and not in a field. */
    COPIED,

    /** The same, and the Limpeza failed. */
    COPIED_WITHOUT_CLEANUP,

    /** The recording broke before the end, so the text is only of a part. */
    END_MISSING,

    /** There is no Ditado in a password field, nor in a sensitive one. */
    PASSWORD_FIELD,

    /** The recording was too short, or had no voice. */
    NOTHING_HEARD,

    /** The Limpeza failed, and the text went in as it was heard. */
    INSERTED_WITHOUT_CLEANUP,

    /** The same, because Groq has no model of the Limpeza any more. */
    CLEANUP_UNAVAILABLE,
}

/** Something that went wrong, for the user to act on. */
sealed interface Problem {
    /** What its button does, besides "Descartar". Null if there is nothing to do. */
    val action: Action?

    enum class Action { RETRY, OPEN_KEY_SETTINGS, OPEN_MICROPHONE_SETTINGS }

    data object NoConnection : Problem {
        override val action = Action.RETRY
    }

    data class RateLimited(
        /** Until Groq takes requests again. Null if it did not say, or if it already does. */
        val minutes: Int?,
    ) : Problem {
        override val action = Action.RETRY
    }

    /** There is no key, Android cannot read it, or Groq does not take it. The settings tell which. */
    data class KeyRefused(
        /** The user was already in the settings, perhaps to change it. */
        val wasInSettings: Boolean = false,
    ) : Problem {
        override val action = if (wasInSettings) Action.RETRY else Action.OPEN_KEY_SETTINGS
    }

    /** There is no text, for any other reason. */
    data object Unavailable : Problem {
        override val action = Action.RETRY
    }

    /** There was a text, but it is not in the field nor in the clipboard. */
    data object TextLost : Problem {
        override val action = Action.RETRY
    }

    /** It may not be used, or did not open. There is no audio. */
    data object Microphone : Problem {
        override val action = Action.OPEN_MICROPHONE_SETTINGS
    }

    /** The microphone was fine, but there is no audio that can be used. */
    data object RecordingFailed : Problem {
        override val action = null
    }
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
    /** Whether the balloon is at the left of the circle, and not over it. */
    val isBeside: Boolean = false,
)

/**
 * The content with a balloon of this size, which is over the circle. Where
 * there is no room up to the top of the [screen], it is at the left of the
 * circle. Taller than the room there too, it [goesDown], perhaps over the
 * keyboard: a balloon that is cut could not be read nor closed.
 */
fun Fab.Shown.withBalloon(width: Int, height: Int, gap: Int, fabSize: Int, screen: Bounds): Content {
    val above = height + gap
    if (y - above >= screen.top) return Content(maxOf(width, fabSize), above + fabSize, circleY = above + fabSize / 2)
    // Both end at the same height, unless the balloon has to go down to be whole.
    val both = maxOf(height, fabSize)
    val top = maxOf(y + fabSize - both, screen.top)
    return Content(width + gap + fabSize, both, circleY = y + fabSize / 2 - top, isBeside = true)
}

/** Whether a part of it is lower than the FAB. */
fun Content.goesDown(fabSize: Int): Boolean = height > circleY + fabSize / 2

/** What a balloon needs. */
data class Size(val width: Int, val height: Int)

/**
 * The content with a balloon that [measure] makes no wider than [widest], or
 * than [room] if it would go down otherwise: wider, it is lower. The last size
 * that was measured is the one of the content.
 */
fun Fab.Shown.withBalloon(widest: Int, room: Int, gap: Int, fabSize: Int, screen: Bounds, measure: (Int) -> Size): Content {
    fun fit(width: Int) = measure(width).let { withBalloon(it.width, it.height, gap, fabSize, screen) }
    val content = fit(widest)
    return if (content.goesDown(fabSize)) fit(room) else content
}

/** The place for when the screen turns and no keyboard gives another one: as far from the right side as it was. */
fun Fab.Shown.turned(from: Bounds, to: Bounds, fabSize: Int): Fab.Shown =
    if (from == to) this else Fab.Shown(x + to.right - from.right, minOf(y, to.bottom - fabSize))

/** The top left corner of a window. */
data class Corner(val x: Int, val y: Int)

/** Puts the circle at the height of the FAB, and all of the [content] inside the [screen], which wins. */
fun Fab.Shown.placeOf(content: Content, fabSize: Int, screen: Bounds): Corner = Corner(
    x = minOf(x + fabSize + content.overhang, screen.right).minus(content.width).coerceAtLeast(screen.left),
    y = (y + fabSize / 2 - content.circleY).coerceAtMost(screen.bottom - content.height).coerceAtLeast(screen.top),
)
