package io.github.marciorf.openmic.widget

/** What the user does in the Widget. */
interface WidgetListener {
    /** A touch on the FAB, or on the circle in its place. */
    fun onTouch()

    /** The ✓. */
    fun onFinish()

    /** The ✕. */
    fun onCancel()

    /** The main button of an error. */
    fun onAct()

    /** "Descartar", in an error. */
    fun onDiscard()
}
