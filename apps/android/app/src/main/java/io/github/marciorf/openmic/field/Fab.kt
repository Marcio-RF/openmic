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
    }
}

/** [keyboard] is null while it is closed, and [field] while no field that can be read has the focus. */
fun fab(keyboard: Bounds?, field: FocusedField?, size: Int, margin: Int): Fab = when {
    keyboard == null || keyboard.top >= keyboard.bottom -> Fab.Hidden(Fab.Reason.KEYBOARD_CLOSED)
    // A field that the app marked as sensitive also ends here: Android does not
    // show it to a service that is not an accessibility tool.
    field == null || !field.known -> Fab.Hidden(Fab.Reason.NO_FIELD)
    field.secret -> Fab.Hidden(Fab.Reason.SECRET_FIELD)
    else -> Fab.Shown(
        x = maxOf(keyboard.right - margin - size, 0),
        y = maxOf(keyboard.top - margin - size, 0),
    )
}

/** Where the FAB shows while there is a Ditado, which only a touch on it concludes. [before] is where it was. */
fun Fab.duringDictation(before: Fab): Fab = if (this is Fab.Hidden && before is Fab.Shown) before else this
