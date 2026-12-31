package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.field.Fab.Reason.HEIGHT_NOT_READ
import io.github.marciorf.openmic.field.Fab.Reason.KEYBOARD_CLOSED
import io.github.marciorf.openmic.field.Fab.Reason.SECRET_FIELD
import io.github.marciorf.openmic.field.RestingHeight.Dragged
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the sizes of the emulator: 1080 x 2400, 420 dpi, a FAB of 56 dp and a margin of 12 dp. */
class RestingFabTest {
    private val places = mutableListOf<Fab>()
    private val kept = mutableListOf<Int>()
    private val fab = RestingFab(size = 147, margin = 32, slop = 21, density = 2.625f, places::add, kept::add).apply {
        onHeight(RestingHeight.Default)
        places.clear()
    }

    @Test
    fun `a FAB that was never dragged is just above the keyboard`() {
        fab.keyboardAt(OPEN)

        assertEquals(at(1338), fab.place)
        assertEquals(listOf(at(1338)), places)
    }

    @Test
    fun `while the stored height was not read, the FAB is hidden, and the first place where it shows is the stored one`() {
        val fab = notRead()
        fab.keyboardAt(2362)
        fab.keyboardAt(OPEN)
        fab.onHeight(RestingHeight.NotRead)

        assertEquals(Fab.Hidden(HEIGHT_NOT_READ), fab.place)
        fab.onHeight(Dragged(200))
        assertEquals(listOf(at(1517 - 525 - 147)), places.filterIsInstance<Fab.Shown>())
        assertEquals(fab.place, places.last())
    }

    @Test
    fun `a FAB that turns out to have no stored height shows just above the keyboard`() {
        val fab = notRead()
        fab.keyboardAt(OPEN)
        assertEquals(Fab.Hidden(HEIGHT_NOT_READ), fab.place)

        fab.onHeight(RestingHeight.Default)

        assertEquals(at(1338), fab.place)
        assertEquals(at(1338), places.last())
    }

    @Test
    fun `a FAB that waits for its height takes no finger`() {
        val fab = notRead()
        fab.keyboardAt(OPEN)

        assertFalse("the FAB took a finger", fab.onDown(975f, 1411f))
    }

    /** `Dictation` starts no Ditado over a secret field, and knows it by the reason. */
    @Test
    fun `while the height was not read, what hides the FAB anyway is still the reason`() {
        val fab = notRead()

        fab.update(null, null, TOP)
        assertEquals(Fab.Hidden(KEYBOARD_CLOSED), fab.place)
        fab.update(Bounds(0, OPEN, 1080, 2400), FIELD.copy(password = true), TOP)
        assertEquals(Fab.Hidden(SECRET_FIELD), fab.place)
    }

    @Test
    fun `the stored height, in dp, is that of the FAB from then on, also when it comes after the keyboard`() {
        fab.keyboardAt(OPEN)
        fab.onHeight(Dragged(200))

        assertEquals(at(1517 - 525 - 147), fab.place)
        assertEquals(fab.place, places.last())
        fab.keyboardAt(1417)
        assertEquals(at(1417 - 525 - 147), fab.place)
        assertEquals(emptyList<Int>(), kept)
    }

    @Test
    fun `a drag takes the FAB with the finger, up and down, and keeps the height once, at its end`() {
        fab.keyboardAt(OPEN)

        fab.onDown(975f, 1411f)
        fab.onMove(975f, 1311f)
        assertEquals(at(1238), fab.place)
        assertTrue(fab.isDragged)
        fab.onMove(975f, 911f)
        fab.onMove(975f, 1011f)
        assertEquals(at(938), fab.place)
        assertEquals(emptyList<Int>(), kept)

        assertFalse("it was a touch", fab.onUp(975f, 1011f))
        assertFalse(fab.isDragged)
        // 432 px from the keyboard.
        assertEquals(listOf(165), kept)
        assertNear(938, fab.place)
        assertEquals(fab.place, places.last())
    }

    @Test
    fun `during a Ditado there is no drag, and one that was in progress ends without a trace`() {
        fab.keyboardAt(OPEN)
        fab.onDown(975f, 1411f)
        fab.onMove(975f, 1011f)

        fab.isAtRest = false

        assertEquals(at(1338), fab.place)
        assertFalse(fab.isDragged)
        fab.onMove(975f, 911f)
        assertFalse("the finger that is still there is no touch", fab.onUp(975f, 911f))
        assertFalse("the FAB took a finger", fab.onDown(975f, 1411f))
        fab.onMove(975f, 1011f)
        fab.onUp(975f, 1011f)
        assertEquals(at(1338), fab.place)
        assertEquals(emptyList<Int>(), kept)

        fab.isAtRest = true
        assertTrue(fab.onDown(975f, 1411f))
    }

    @Test
    fun `what was kept puts the FAB at the same place after the service restarts`() {
        fab.keyboardAt(OPEN)
        fab.drag(975f to 1411f, 975f to 1001f)

        val restarted = RestingFab(147, 32, 21, 2.625f, {}, {})
        restarted.keyboardAt(OPEN)
        restarted.onHeight(Dragged(kept.single()))

        assertEquals(fab.place, restarted.place)
    }

    @Test
    fun `the FAB stays at the right when the finger moves sideways, and a drag only to the side changes nothing`() {
        fab.keyboardAt(OPEN)

        fab.onDown(975f, 1411f)
        fab.onMove(300f, 1311f)
        assertEquals(at(1238), fab.place)
        fab.onCancel()

        assertFalse("it was a touch", fab.drag(975f to 1411f, 700f to 1395f, 400f to 1420f))
        assertEquals(at(1338), fab.place)
        assertEquals(emptyList<Int>(), kept)
    }

    @Test
    fun `a move up to the touch slop is a touch, and one over it is not, even if the finger comes back`() {
        fab.keyboardAt(OPEN)

        assertTrue(fab.drag(975f to 1411f))
        assertTrue(fab.drag(975f to 1411f, 975f to 1390f, 990f to 1424f))
        assertEquals(at(1338), fab.place)
        assertFalse(fab.drag(975f to 1411f, 975f to 1389f, 975f to 1411f))
        assertFalse(fab.drag(975f to 1411f, 953f to 1411f, 975f to 1411f))
        // Each axis is under the slop, and the way of the finger is not.
        assertFalse(fab.drag(975f to 1411f, 959f to 1395f))
        assertEquals(emptyList<Int>(), kept)
    }

    /** On the emulator, the last move was 64 px before the end. */
    @Test
    fun `the FAB ends where the finger goes up, also when Android did not tell the last move`() {
        fab.keyboardAt(OPEN)

        fab.onDown(975f, 1411f)
        fab.onMove(975f, 1075f)
        assertFalse("it was a touch", fab.onUp(975f, 1011f))
        assertNear(938, fab.place)

        fab.onDown(975f, 1011f)
        assertFalse("it was a touch", fab.onUp(975f, 1111f))
        assertNear(1038, fab.place)
    }

    @Test
    fun `a drag stops at the keyboard and at the status bar, and comes back with the finger`() {
        fab.keyboardAt(OPEN)

        fab.onDown(975f, 1411f)
        fab.onMove(975f, 2000f)
        assertEquals(at(1338), fab.place)
        fab.onMove(975f, 0f)
        assertEquals(at(TOP), fab.place)
        fab.onMove(975f, 1000f)
        assertEquals(at(927), fab.place)
        fab.onUp(975f, 0f)

        // 1307 px, and not the 1443 of the finger.
        assertEquals(listOf(498), kept)
        assertNear(TOP, fab.place)
    }

    @Test
    fun `a stored height that does not fit in landscape shows at the limit, and is there again in portrait`() {
        fab.onHeight(Dragged(400))
        fab.keyboardAt(OPEN)
        assertEquals(at(1517 - 1050 - 147), fab.place)

        fab.update(LANDSCAPE, FIELD, top = TOP)
        assertEquals(Fab.Shown(x = 2221, y = TOP), fab.place)
        // Against the limit, up and to the side.
        fab.drag(2300f to 130f, 2300f to 20f)
        fab.drag(2300f to 130f, 1900f to 140f)
        assertEquals(emptyList<Int>(), kept)

        fab.keyboardAt(OPEN)
        assertEquals(at(1517 - 1050 - 147), fab.place)
    }

    @Test
    fun `a drag from the limit starts where the FAB shows, and not at the stored height`() {
        fab.onHeight(Dragged(400))
        fab.update(LANDSCAPE, FIELD, top = TOP)

        fab.onDown(2300f, 130f)
        fab.onMove(2300f, 180f)

        assertEquals(Fab.Shown(x = 2221, y = TOP + 50), fab.place)
    }

    /** The places that the emulator gave while the keyboard opened. */
    @Test
    fun `a drag while the keyboard opens keeps the distance that the finger made, and not that of the way`() {
        fab.keyboardAt(2362)
        fab.onDown(975f, 2256f)
        fab.onMove(975f, 2156f)
        fab.keyboardAt(1891)
        fab.keyboardAt(OPEN)
        assertEquals(at(1238), fab.place)
        fab.onUp(975f, 2156f)

        // 132 px.
        assertEquals(listOf(50), kept)
    }

    /** The places that the emulator gave while the keyboard closed: in one run it was hidden at once. */
    @Test
    fun `a keyboard that closes ends the drag and leaves the height as it was`() {
        for (way in listOf(listOf(2395), emptyList())) {
            fab.keyboardAt(OPEN)
            fab.onDown(975f, 1411f)
            fab.onMove(975f, 1111f)
            way.forEach { fab.keyboardAt(it) }
            fab.update(null, null, TOP)

            assertEquals(Fab.Hidden(KEYBOARD_CLOSED), fab.place)
            assertFalse(fab.isDragged)
            fab.onMove(975f, 1011f)
            assertFalse("it was a touch", fab.onUp(975f, 1011f))
            assertEquals(emptyList<Int>(), kept)
            fab.keyboardAt(OPEN)
            assertEquals(at(1338), fab.place)
        }
    }

    @Test
    fun `a drag that ends without the finger going up puts the FAB back`() {
        fab.keyboardAt(OPEN)
        fab.onDown(975f, 1411f)
        fab.onMove(975f, 1111f)

        fab.onCancel()

        assertEquals(at(1338), fab.place)
        assertEquals(at(1338), places.last())
        fab.onMove(975f, 1011f)
        assertEquals(at(1338), fab.place)
        assertFalse("it was a touch", fab.onUp(975f, 1011f))
        assertEquals(emptyList<Int>(), kept)
    }

    @Test
    fun `a stored height that arrives during a drag does not move the FAB under the finger`() {
        fab.keyboardAt(OPEN)
        fab.onDown(975f, 1411f)
        fab.onMove(975f, 1311f)

        fab.onHeight(Dragged(300))

        assertEquals(at(1238), fab.place)
    }

    /** As the service makes it, before the core answers. */
    private fun notRead() = RestingFab(147, 32, 21, 2.625f, places::add, kept::add)

    private fun RestingFab.keyboardAt(top: Int) = update(Bounds(0, top, 1080, 2400), FIELD, TOP)

    /** Gives whether it was a touch. */
    private fun RestingFab.drag(from: Pair<Float, Float>, vararg to: Pair<Float, Float>): Boolean {
        onDown(from.first, from.second)
        to.forEach { (x, y) -> onMove(x, y) }
        val (x, y) = to.lastOrNull() ?: from
        return onUp(x, y)
    }

    private fun at(y: Int) = Fab.Shown(x = 901, y = y)

    /** A whole dp has 2 or 3 pixels. */
    private fun assertNear(y: Int, fab: Fab) = assertEquals(y.toFloat(), (fab as Fab.Shown).y.toFloat(), 2f)

    private companion object {
        const val OPEN = 1517

        /** Of the status bar. */
        const val TOP = 63
        val LANDSCAPE = Bounds(left = 0, top = 500, right = 2400, bottom = 1080)
        val FIELD = FocusedField("com.example.app")
    }
}
