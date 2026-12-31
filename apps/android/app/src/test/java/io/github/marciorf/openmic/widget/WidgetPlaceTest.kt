package io.github.marciorf.openmic.widget

import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetPlaceTest {
    /** Of a Galaxy S23+ in portrait, below the status bar. */
    private val screen = Bounds(left = 0, top = 90, right = 1080, bottom = 2340)
    private val landscape = Bounds(left = 0, top = 90, right = 2340, bottom = 1080)
    private val fab = Fab.Shown(x = 890, y = 1310)
    private val row = Content(width = 480, height = 220, circleY = 110, overhang = 10)
    private val balloon = Content(width = 600, height = 400, circleY = 340)

    @Test
    fun `the FAB is exactly where the field says`() {
        assertEquals(Corner(890, 1310), place(fab, Content(width = 150, height = 150, circleY = 75)))
    }

    @Test
    fun `the circle is at the height of the FAB, and the rest goes to the left and up`() {
        assertEquals(Corner(570, 1275), place(fab, row))
        assertEquals(Corner(440, 1045), place(fab, balloon))
    }

    @Test
    fun `at any height of the FAB, all of it is on the screen`() {
        for (content in listOf(row, balloon)) {
            assertEquals(90, place(Fab.Shown(890, 0), content).y)
            assertEquals(2340 - content.height, place(Fab.Shown(890, 2300), content).y)
        }
    }

    @Test
    fun `a content wider than what is at the left of the FAB is still all on the screen`() {
        val beside = Fab.Shown(x = 200, y = 1310)

        assertEquals(0, place(beside, row).x)
        assertEquals(480, place(Fab.Shown(x = 1000, y = 1310), balloon).x)
    }

    // The balloon of a notice or of an error.

    @Test
    fun `the balloon is over the circle, which stays at the height of the FAB`() {
        val content = fab.withBalloon(width = 600, height = 300)

        assertEquals(Content(width = 600, height = 470, circleY = 395), content)
        assertEquals(Corner(440, 1310 - 320), place(fab, content))
    }

    @Test
    fun `without room up to the top, the balloon is beside the circle, and goes below the FAB only if it is taller than the room up to the top`() {
        // As in landscape, or with a FAB that the user dragged up.
        for ((y, height, top) in listOf(
            // Exactly enough: 20 of the gap, and 300.
            Triple(410, 300, 90),
            Triple(409, 300, 409 + 150 - 300),
            Triple(300, 300, 150),
            // Without room to end where the FAB does, it goes down.
            Triple(200, 300, 90),
            Triple(90, 100, 90),
        )) {
            val at = Fab.Shown(x = 890, y)
            val content = at.withBalloon(width = 600, height)

            assertEquals("$y", y != 410, content.isBeside)
            assertEquals("$y", Corner(if (y == 410) 440 else 890 + 150 - 770, top), place(at, content))
            assertEquals("the circle, $y", y + 75, top + content.circleY)
            assertEquals("$y", if (y == 410) 470 else maxOf(height, 150), content.height)
            assertEquals("$y", y == 200, content.goesDown(fabSize = 150))
        }
    }

    /** In landscape with a large text, it was over three rows of the keyboard. */
    @Test
    fun `a balloon that would go below the FAB, where the keyboard is, gets wider instead`() {
        for ((y, widths, expected) in listOf(
            Triple(430, listOf(700), Content(width = 600, height = 490, circleY = 415)),
            // Beside the circle, with just enough room.
            Triple(260, listOf(700), Content(width = 770, height = 320, circleY = 245, isBeside = true)),
            Triple(259, listOf(700, 1800), Content(width = 1370, height = 180, circleY = 105, isBeside = true)),
            // Not enough either, but there is nothing better.
            Triple(100, listOf(700, 1800), Content(width = 1370, height = 180, circleY = 85, isBeside = true)),
        )) {
            val measured = mutableListOf<Int>()

            val content = Fab.Shown(x = 2200, y).withBalloon(widest = 700, room = 1800, gap = 20, fabSize = 150, landscape) {
                measured += it
                if (it >= 1200) Size(1200, 180) else Size(600, 320)
            }

            assertEquals("$y", expected, content)
            assertEquals("$y", widths, measured)
        }
    }

    // The turn of the screen with the keyboard closed.

    @Test
    fun `after the screen turns, the Widget is as far from the right side as before, and on the screen`() {
        assertEquals(Fab.Shown(x = 2150, y = 930), fab.turned(from = screen, to = landscape, fabSize = 150))
        assertEquals(Fab.Shown(x = 890, y = 400), Fab.Shown(x = 2150, y = 400).turned(from = landscape, to = screen, fabSize = 150))
        assertEquals(fab, fab.turned(from = screen, to = screen, fabSize = 150))
    }

    private fun Fab.Shown.withBalloon(width: Int, height: Int) = withBalloon(width, height, gap = 20, fabSize = 150, screen)

    private fun place(fab: Fab.Shown, content: Content) = fab.placeOf(content, fabSize = 150, screen)
}
