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
        assertEquals(Fab.Shown(x = 890, y = 1310), fab(keyboard, field, size = 150, margin = 40))
    }

    @Test
    fun `with the keyboard closed, the FAB is hidden`() {
        assertEquals(Fab.Hidden(KEYBOARD_CLOSED), fab(null, field, size = 150, margin = 40))
    }

    @Test
    fun `a keyboard that takes no space is closed`() {
        val nothing = Bounds(left = 0, top = 2340, right = 1080, bottom = 2340)

        assertEquals(Fab.Hidden(KEYBOARD_CLOSED), fab(nothing, field, size = 150, margin = 40))
    }

    @Test
    fun `over a secret field, the FAB is hidden`() {
        assertEquals(Fab.Hidden(SECRET_FIELD), fab(keyboard, field.copy(password = true), size = 150, margin = 40))
    }

    @Test
    fun `when no field can be read, which is how Android hides a sensitive one, the FAB is hidden`() {
        assertEquals(Fab.Hidden(NO_FIELD), fab(keyboard, null, size = 150, margin = 40))
    }

    @Test
    fun `a keyboard with no room above it does not push the FAB off the screen`() {
        val high = Bounds(left = 100, top = 120, right = 800, bottom = 900)

        assertEquals(Fab.Shown(x = 610, y = 0), fab(high, field, size = 150, margin = 40))
    }

    @Test
    fun `when only the container of the field is known, the app has to say what type of field it is`() {
        val container = field.copy(editable = false)

        assertEquals(Fab.Hidden(NO_FIELD), fab(keyboard, container, size = 150, margin = 40))
        assertEquals(
            Fab.Hidden(NO_FIELD),
            fab(keyboard, container.copy(editorInputType = InputType.TYPE_NULL), size = 150, margin = 40),
        )
        assertEquals(
            Fab.Shown(x = 890, y = 1310),
            fab(keyboard, container.copy(editorInputType = InputType.TYPE_CLASS_TEXT), size = 150, margin = 40),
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
}
