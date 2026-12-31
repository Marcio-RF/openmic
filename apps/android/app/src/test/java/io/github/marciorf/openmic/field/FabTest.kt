package io.github.marciorf.openmic.field

import android.text.InputType
import io.github.marciorf.openmic.field.Fab.Reason.KEYBOARD_CLOSED
import io.github.marciorf.openmic.field.Fab.Reason.NO_FIELD
import io.github.marciorf.openmic.field.Fab.Reason.SECRET_FIELD
import org.junit.Assert.assertEquals
import org.junit.Test

class FabTest {
    /** Of a Galaxy S23+ in portrait. */
    private val keyboard = Bounds(left = 0, top = 1500, right = 1080, bottom = 2340)
    private val field = FocusedField("com.example.app")

    @Test
    fun `with the keyboard open, the FAB is above it and at its right`() {
        assertEquals(Fab.Shown(x = 890, y = 1310), place(keyboard, field))
    }

    @Test
    fun `with the keyboard closed, the FAB is hidden`() {
        assertEquals(Fab.Hidden(KEYBOARD_CLOSED), place(null, field))
    }

    @Test
    fun `a keyboard that takes no space is closed`() {
        val nothing = Bounds(left = 0, top = 2340, right = 1080, bottom = 2340)

        assertEquals(Fab.Hidden(KEYBOARD_CLOSED), place(nothing, field))
    }

    @Test
    fun `over a secret field, the FAB is hidden`() {
        assertEquals(Fab.Hidden(SECRET_FIELD), place(keyboard, field.copy(password = true)))
    }

    @Test
    fun `when no field can be read, which is how Android hides a sensitive one, the FAB is hidden`() {
        assertEquals(Fab.Hidden(NO_FIELD), place(keyboard, null))
    }

    @Test
    fun `a keyboard with no room above it does not push the FAB off the screen, nor under the status bar`() {
        val high = Bounds(left = 100, top = 220, right = 800, bottom = 900)

        assertEquals(Fab.Shown(x = 610, y = 90), place(high, field))
    }

    @Test
    fun `the height that the user chose counts from the top of the keyboard, whatever the keyboard`() {
        assertEquals(Fab.Shown(x = 890, y = 1050), place(keyboard, field, height = 300))
        assertEquals(Fab.Shown(x = 890, y = 950), place(keyboard.copy(top = 1400), field, height = 300))
    }

    @Test
    fun `a height that does not fit is the limit, at the keyboard and at the status bar`() {
        assertEquals(Fab.Shown(x = 890, y = 1310), place(keyboard, field, height = 0))
        assertEquals(Fab.Shown(x = 890, y = 90), place(keyboard, field, height = 1260))
        assertEquals(Fab.Shown(x = 890, y = 90), place(keyboard, field, height = 5000))
    }

    @Test
    fun `when only the container of the field is known, the app has to say what type of field it is`() {
        val container = field.copy(editable = false)

        assertEquals(Fab.Hidden(NO_FIELD), place(keyboard, container))
        assertEquals(
            Fab.Hidden(NO_FIELD),
            place(keyboard, container.copy(editorInputType = InputType.TYPE_NULL)),
        )
        assertEquals(
            Fab.Shown(x = 890, y = 1310),
            place(keyboard, container.copy(editorInputType = InputType.TYPE_CLASS_TEXT)),
        )
    }

    @Test
    fun `during a Ditado, a FAB that would hide stays where it was, or nobody could conclude it`() {
        val before = Fab.Shown(x = 890, y = 1310)
        val moved = Fab.Shown(x = 890, y = 900)

        for (reason in listOf(KEYBOARD_CLOSED, NO_FIELD, SECRET_FIELD)) {
            assertEquals(before, Fab.Hidden(reason).duringDictation(before))
        }
        assertEquals(moved, moved.duringDictation(before))
        assertEquals(Fab.Hidden(NO_FIELD), Fab.Hidden(NO_FIELD).duringDictation(Fab.Hidden(KEYBOARD_CLOSED)))
    }

    /** Android tells where the keyboard is while it slides away. */
    @Test
    fun `during a Ditado, a keyboard that goes down does not take the Widget with it, but a turn of the screen does`() {
        val before = Fab.Shown(x = 890, y = 1310)

        assertEquals(before, Fab.Shown(x = 890, y = 2150).duringDictation(before))
        val turned = Fab.Shown(x = 2150, y = 1500)
        assertEquals(turned, turned.duringDictation(before))
    }

    /** The status bar has 90. */
    private fun place(keyboard: Bounds?, field: FocusedField?, height: Int = 40) =
        fab(keyboard, field, size = 150, margin = 40, height = height, top = 90)
}
