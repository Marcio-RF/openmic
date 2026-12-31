package io.github.marciorf.openmic.field

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * The FAB at rest: where it shows, and what a finger on it means. A drag only
 * changes its height over the keyboard, and never its side. The sizes are in
 * pixels, and so are the points, which are of the screen: the window moves
 * under the finger.
 */
class RestingFab(
    private val size: Int,
    /** To the side of the screen, and the least to the keyboard: there, the Widget is not over it in any state. */
    private val margin: Int,
    /** How far a finger may move in a touch. Android says it. */
    private val slop: Int,
    /** Pixels in a dp. */
    private val density: Float,
    /** Gets each new place, also during a drag. */
    private val onPlace: (Fab) -> Unit,
    /** Gets the height that the user dragged the FAB to, in dp, for [onHeight] after a restart. */
    private val keep: (Int) -> Unit,
) {
    private var keyboard: Bounds? = null
    private var field: FocusedField? = null
    private var top = 0

    /** The one that the user chose, which may not fit now. Null while nobody knows it, and the FAB is then hidden. */
    private var height: Int? = null

    /** The finger on the FAB, until it goes up or something takes the FAB from it. */
    private var finger: Finger? = null

    var place: Fab = Fab.Hidden(Fab.Reason.SERVICE_OFF)
        private set

    /** Whether there is no Ditado, nor what it left. Only then does a finger drag the FAB. */
    var isAtRest = true
        set(value) {
            field = value
            // A Ditado can start without this finger: TalkBack has its own touch.
            if (!value) onCancel()
        }

    val isDragged get() = finger?.isDrag == true

    /** What Android shows now. [top] is where the visible area of the screen begins. */
    fun update(keyboard: Bounds?, field: FocusedField?, top: Int) {
        this.keyboard = keyboard
        this.field = field
        this.top = top
        if (placeAt(height) is Fab.Hidden) finger = null
        show()
    }

    fun onHeight(resting: RestingHeight) {
        height = when (resting) {
            RestingHeight.NotRead -> null
            RestingHeight.Default -> margin
            is RestingHeight.Dragged -> (resting.dp * density).roundToInt()
        }
        show()
    }

    /** Whether the FAB takes this finger, until it goes up. */
    fun onDown(x: Float, y: Float): Boolean {
        if (!isAtRest) return false
        val shown = place as? Fab.Shown ?: return false
        val keyboard = keyboard ?: return false
        // Not the chosen height: at a limit, the FAB would wait for the finger to get there.
        finger = Finger(x, y, height = keyboard.top - shown.y - size)
        return true
    }

    fun onMove(x: Float, y: Float) {
        val finger = finger ?: return
        finger.moveTo(x, y)
        if (finger.movesFab) show()
    }

    /** True if it was a touch. The end of a drag is not. */
    fun onUp(x: Float, y: Float): Boolean {
        // With the screen busy, Android may not tell the last move.
        onMove(x, y)
        val finger = finger ?: return false
        val dragged = place
        this.finger = null
        if (!finger.isDrag) return true
        val keyboard = keyboard
        // Against a limit, the FAB did not move, and the chosen height is still the one.
        if (keyboard != null && dragged is Fab.Shown && dragged != placeAt(height)) {
            val dp = ((keyboard.top - dragged.y - size) / density).roundToInt()
            onHeight(RestingHeight.Dragged(dp))
            keep(dp)
        } else {
            show()
        }
        return false
    }

    /** The finger no longer has the FAB, which goes back to where it was. */
    fun onCancel() {
        if (finger == null) return
        finger = null
        show()
    }

    private fun show() {
        val finger = finger
        place = placeAt(if (finger?.movesFab == true) finger.height else height)
        onPlace(place)
    }

    private fun placeAt(height: Int?): Fab {
        val fab = fab(keyboard, field, size, margin, height ?: margin, top)
        return if (height == null && fab is Fab.Shown) Fab.Hidden(Fab.Reason.HEIGHT_NOT_READ) else fab
    }

    /**
     * It moves the height, and not a point of the screen: the keyboard may still
     * be on its way when the finger comes.
     */
    private inner class Finger(private val startX: Float, private val startY: Float, height: Int) {
        private val startHeight = height
        var height = height
            private set
        var isDrag = false
            private set

        /** Not in a drag only to the side, which would change the height by the shake of the hand. */
        var movesFab = false
            private set

        fun moveTo(x: Float, y: Float) {
            if (hypot(x - startX, y - startY) > slop) isDrag = true
            if (abs(y - startY) > slop) movesFab = true
            height = startHeight + (startY - y).roundToInt()
        }
    }
}
