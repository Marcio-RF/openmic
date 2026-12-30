package io.github.marciorf.openmic.widget

import io.github.marciorf.openmic.field.Bounds
import io.github.marciorf.openmic.field.Fab
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetPlaceTest {
    /** Of a Galaxy S23+ in portrait, below the status bar. */
    private val screen = Bounds(left = 0, top = 90, right = 1080, bottom = 2340)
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

    private fun place(fab: Fab.Shown, content: Content) = fab.placeOf(content, fabSize = 150, screen)
}
