package io.github.marciorf.openmic.field

/** A rectangle of the screen, in pixels. */
data class Bounds(val left: Int, val top: Int, val right: Int, val bottom: Int)

/** Whether the FAB shows, and where. */
sealed interface Fab {
    /** The top left corner of the FAB, in pixels of the screen. */
    data class Shown(val x: Int, val y: Int) : Fab

    data class Hidden(val reason: Reason) : Fab

    enum class Reason {
        /** The user has the Accessibility Service off, or Android did not start it yet. */
        SERVICE_OFF,
        KEYBOARD_CLOSED,
        NO_FIELD,
        SECRET_FIELD,

        /** The FAB would show, but the height that the user dragged it to is not known yet. */
        HEIGHT_NOT_READ,
    }
}

/**
 * [keyboard] is null while it is closed, and [field] while no field that can be
 * read has the focus. [height] is from the top of the keyboard to the FAB. One
 * under the [margin], or over the [top] of the visible area, shows at that
 * limit; with no room for both, the top wins.
 */
fun fab(keyboard: Bounds?, field: FocusedField?, size: Int, margin: Int, height: Int, top: Int): Fab = when {
    keyboard == null || keyboard.top >= keyboard.bottom -> Fab.Hidden(Fab.Reason.KEYBOARD_CLOSED)
    // A field that the app marked as sensitive also ends here: Android does not
    // show it to a service that is not an accessibility tool.
    field == null || !field.known -> Fab.Hidden(Fab.Reason.NO_FIELD)
    field.secret -> Fab.Hidden(Fab.Reason.SECRET_FIELD)
    else -> Fab.Shown(
        x = maxOf(keyboard.right - margin - size, 0),
        y = maxOf(keyboard.top - maxOf(height, margin) - size, top),
    )
}

/**
 * Where the Widget shows while there is a Ditado, from where the FAB would.
 * [before] is where it was. It goes up with a keyboard that grows, but not
 * down: a keyboard that closes slides away first, and the user is about to
 * touch the ✓ where it is.
 */
fun Fab.duringDictation(before: Fab): Fab = when {
    before !is Fab.Shown -> this
    this !is Fab.Shown -> before
    // With another x, the screen has turned.
    x == before.x && y > before.y -> before
    else -> this
}
