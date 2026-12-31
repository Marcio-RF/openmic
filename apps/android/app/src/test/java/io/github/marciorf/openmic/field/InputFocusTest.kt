package io.github.marciorf.openmic.field

import org.junit.Assert.assertEquals
import org.junit.Test

class InputFocusTest {
    private val field = InputFocus(node = "field", isField = true, input = 3)
    private val page = InputFocus(node = "page", isField = false, input = 3)

    @Test
    fun `in a field that Android shows, the user is still in it whatever the keyboard does`() {
        for (input in listOf(3, 4, null)) assertEquals(true, field.copy(input = input).isStillIn(field))
    }

    @Test
    fun `in another field the user is not in the origin, not even if the page made the same field anew`() {
        assertEquals(false, field.copy(node = "another").isStillIn(field))
        assertEquals(false, field.copy(node = "another", input = 4).isStillIn(field))
        assertEquals(false, page.isStillIn(field))
        assertEquals(false, field.isStillIn(page))
    }

    @Test
    fun `in a page that does not show its fields, another input is another field`() {
        assertEquals(true, page.isStillIn(page))
        assertEquals(false, page.copy(input = 4).isStillIn(page))
    }

    @Test
    fun `in a page that does not show its fields, without an input nobody knows where the user is`() {
        val unknown = page.copy(input = null)

        assertEquals(false, unknown.isStillIn(unknown))
        assertEquals(false, unknown.isStillIn(page))
        assertEquals(false, page.isStillIn(unknown))
    }
}
