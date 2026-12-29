package io.github.marciorf.openmic.field

import android.text.InputType.TYPE_CLASS_NUMBER
import android.text.InputType.TYPE_CLASS_PHONE
import android.text.InputType.TYPE_CLASS_TEXT
import android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
import android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE
import android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
import android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
import android.text.InputType.TYPE_TEXT_VARIATION_SHORT_MESSAGE
import android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
import android.text.InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT
import android.text.InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
import org.junit.Assert.assertEquals
import org.junit.Test

class FocusedFieldTest {
    private val field = FocusedField("com.example.app")

    @Test
    fun `a field that says it is a password, or that only accessibility tools may read, is secret`() {
        assertEquals(
            listOf(true, true, false),
            listOf(field.copy(password = true), field.copy(sensitive = true), field).map { it.secret },
        )
    }

    @Test
    fun `a password input type is enough, from the field or from what the app told the keyboard`() {
        val text = TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_SHORT_MESSAGE
        val passwords = listOf(
            TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_PASSWORD,
            TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or TYPE_TEXT_FLAG_NO_SUGGESTIONS,
            TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_WEB_PASSWORD,
            TYPE_CLASS_NUMBER or TYPE_NUMBER_VARIATION_PASSWORD,
        )

        assertEquals(emptyList<Int>(), passwords.filterNot {
            field.copy(inputType = it).secret && field.copy(inputType = text, editorInputType = it).secret
        })
    }

    @Test
    fun `the other input types are not secret, even with the number of a password variation in another class`() {
        val others = listOf(
            0,
            TYPE_CLASS_TEXT or TYPE_TEXT_FLAG_MULTI_LINE,
            TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_WEB_EDIT_TEXT,
            TYPE_CLASS_NUMBER,
            TYPE_CLASS_PHONE or TYPE_TEXT_VARIATION_PASSWORD,
        )

        assertEquals(emptyList<Int>(), others.filter { field.copy(inputType = it, editorInputType = it).secret })
    }
}

class FieldTextTest {
    @Test
    fun `the hint of an empty field is not its text, even when the app does not say that it is a hint`() {
        assertEquals(FieldText("", 0, 0), fieldText("Mensagem", hint = "Mensagem", showingHint = false, 0, 0))
        assertEquals(FieldText("", 0, 0), fieldText("Mensagem, foto", hint = null, showingHint = true, 0, 0))
        assertEquals(FieldText("Oi", 2, 2), fieldText("Oi", hint = "Mensagem", showingHint = false, 2, 2))
    }

    @Test
    fun `a field with no text at all cannot be read`() {
        assertEquals(null, fieldText(null, hint = "Mensagem", showingHint = false, -1, -1))
    }
}
