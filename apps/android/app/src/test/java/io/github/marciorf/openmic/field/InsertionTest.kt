package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.field.Insertion.Result.NO_EFFECT
import io.github.marciorf.openmic.field.Insertion.Result.REFUSED
import io.github.marciorf.openmic.field.Insertion.Result.UNCONFIRMED
import io.github.marciorf.openmic.field.Insertion.Result.UNREADABLE
import io.github.marciorf.openmic.field.Insertion.Result.WORKED
import io.github.marciorf.openmic.field.Insertion.Try
import io.github.marciorf.openmic.field.InsertionPath.AT_CURSOR
import io.github.marciorf.openmic.field.InsertionPath.PASTE
import io.github.marciorf.openmic.field.InsertionPath.REPLACE_TEXT
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InsertionTest {
    @Test
    fun `the text counts as inserted if it was seen, or if the field never lets it be seen`() {
        fun wentIn(vararg results: Insertion.Result) =
            Insertion(results.mapIndexed { index, result -> Try(InsertionPath.entries[index], result) }, null).wentIn

        assertEquals(true, wentIn(WORKED))
        assertEquals(true, wentIn(REFUSED, NO_EFFECT, WORKED))
        assertEquals(true, wentIn(REFUSED, UNREADABLE))
        assertEquals("it can be read, and is not there", false, wentIn(REFUSED, UNCONFIRMED))
        assertEquals("the user left before anything was tried", false, wentIn())
        assertEquals(false, wentIn(REFUSED, REFUSED, REFUSED))
        assertEquals(false, wentIn(REFUSED, REFUSED, NO_EFFECT))
    }

    @Test
    fun `the text goes in at the cursor, and nothing else is tried`() = runTest {
        val field = FakeField("Oi, tudo bem", cursor = 3)

        assertEquals(
            Insertion(listOf(Try(AT_CURSOR, WORKED)), "Oi, até já. tudo bem"),
            insert(" até já.", field),
        )
    }

    @Test
    fun `when the cursor way is refused, the text of the field is replaced, with the new text at the cursor`() = runTest {
        val field = object : FakeField("Oi, tudo bem", cursor = 3) {
            override fun insertAtCursor(text: String) = false
        }

        assertEquals(
            Insertion(listOf(Try(AT_CURSOR, REFUSED), Try(REPLACE_TEXT, WORKED)), "Oi, até já. tudo bem"),
            insert(" até já.", field),
        )
        assertEquals("the cursor is after the new text", 11, field.cursor)
    }

    @Test
    fun `a way that is accepted and changes nothing does not count, and pasting comes last`() = runTest {
        val field = object : FakeField("Oi") {
            override fun insertAtCursor(text: String) = true

            override fun replaceText(text: String, cursor: Int) = true
        }

        assertEquals(
            Insertion(listOf(Try(AT_CURSOR, NO_EFFECT), Try(REPLACE_TEXT, NO_EFFECT), Try(PASTE, WORKED)), "Oi. Até já."),
            insert(". Até já.", field),
        )
    }

    @Test
    fun `a field that takes a moment to change does not get the text twice`() = runTest {
        val field = object : FakeField("Oi") {
            override fun insertAtCursor(text: String) = later { type(text) }

            fun later(change: () -> Unit) = true.also {
                this@runTest.launch {
                    delay(400)
                    change()
                }
            }
        }

        assertEquals(Insertion(listOf(Try(AT_CURSOR, WORKED)), "Oi. Até já."), insert(". Até já.", field))
    }

    @Test
    fun `when the field cannot be read afterwards, no other way is tried, so that the text does not go in twice`() =
        runTest {
            val field = object : FakeField("") {
                override fun read() = null
            }

            assertEquals(Insertion(listOf(Try(AT_CURSOR, UNREADABLE)), null), insert("Até já.", field))
            assertEquals("Até já.", field.text)
        }

    @Test
    fun `when the field changed into something else, no other way is tried`() = runTest {
        val field = object : FakeField("Oi") {
            override fun insertAtCursor(text: String) = type("•••")
        }

        assertEquals(Insertion(listOf(Try(AT_CURSOR, UNCONFIRMED)), "Oi•••"), insert(" Até já.", field))
    }

    @Test
    fun `the text of a field that cannot be read is never replaced, so that it is not lost`() = runTest {
        val field = object : FakeField("Rascunho. ") {
            override fun read() = null

            override fun insertAtCursor(text: String) = false
        }

        assertEquals(
            listOf(Try(AT_CURSOR, REFUSED), Try(REPLACE_TEXT, REFUSED), Try(PASTE, UNREADABLE)),
            insert("Até já.", field)?.tries,
        )
        assertEquals("Rascunho. Até já.", field.text)
    }

    @Test
    fun `the text counts when the app adjusts what is around it`() = runTest {
        val field = object : FakeField("Oi") {
            // As a web page does: a space at the end becomes a no-break one, and a line break comes after it.
            override fun insertAtCursor(text: String) = type(text.replace(' ', '\u00a0') + "\n")
        }

        assertEquals(listOf(Try(AT_CURSOR, WORKED)), insert(" Até já.", field)?.tries)
    }

    @Test
    fun `a text that was already in the field does not count as the new one`() = runTest {
        val field = object : FakeField("Até já.") {
            override fun insertAtCursor(text: String) = true
        }

        assertEquals(
            Insertion(listOf(Try(AT_CURSOR, NO_EFFECT), Try(REPLACE_TEXT, WORKED)), "Até já.Até já."),
            insert("Até já.", field),
        )
    }

    @Test
    fun `the selected text gives its place to the new one, whichever end the selection starts from`() = runTest {
        for ((start, end) in listOf(4 to 8, 8 to 4)) {
            val field = object : FakeField("Oi, você") {
                override fun read() = FieldText(text, start, end)

                override fun insertAtCursor(text: String) = false
            }

            assertEquals("Oi, até já.", insert("até já.", field)?.text)
        }
    }

    @Test
    fun `when the field does not tell where the cursor is, the text goes to the end`() = runTest {
        for (cursor in listOf(-1, 90)) {
            val field = object : FakeField("Oi") {
                override fun read() = FieldText(text, cursor, cursor)

                override fun insertAtCursor(text: String) = false
            }

            assertEquals("Oi. Até já.", insert(". Até já.", field)?.text)
        }
    }

    @Test
    fun `a field that can no longer be read after the text does not count as one that never could`() = runTest {
        val field = object : FakeField("Oi") {
            var reads = 0

            override fun read() = if (reads++ == 0) super.read() else null
        }

        assertEquals(Insertion(listOf(Try(AT_CURSOR, UNCONFIRMED)), null), insert(" Até já.", field))
    }

    @Test
    fun `a field that the user left is not read, and nothing is written in it`() = runTest {
        val field = object : SecretField(becomesSecretAfter = 100) {
            override fun inFocus() = false
        }

        assertEquals(Insertion(emptyList(), null), insert("Até já.", field))
        assertEquals(emptyList<String>(), field.used)
    }

    @Test
    fun `a field that is secret is not read, and nothing is written in it`() = runTest {
        val field = SecretField(becomesSecretAfter = 0)

        assertNull(insert("Até já.", field))
        assertEquals(emptyList<String>(), field.used)
    }

    @Test
    fun `when the field becomes secret after it is read, nothing is written in it`() = runTest {
        val field = SecretField(becomesSecretAfter = 1)

        assertNull(insert("Até já.", field))
        assertEquals(listOf("read"), field.used)
    }

    @Test
    fun `when the field becomes secret between two ways, the next one is not tried`() = runTest {
        val field = SecretField(becomesSecretAfter = 2)

        assertNull(insert("Até já.", field))
        assertEquals(listOf("read", "insertAtCursor"), field.used)
    }

    @Test
    fun `when the field becomes secret while the app waits for the text, it is not read again`() = runTest {
        // Read, replaced at the second way, and read twice while it waits.
        val field = SecretField(becomesSecretAfter = 5)

        assertNull(insert("Até já.", field))
        assertEquals(listOf("read", "insertAtCursor", "replaceText", "read", "read"), field.used)
    }

    @Test
    fun `when the field becomes secret after the text went in, it is not read for the result`() = runTest {
        val field = object : FakeField("Oi") {
            var reads = 0

            override fun secret() = reads == 2

            override fun read() = super.read().also { reads++ }
        }

        assertNull(insert(" Até já.", field))
        assertEquals(2, field.reads)
    }

    @Test
    fun `printing what was read from a field does not show its text`() {
        assertEquals("FieldText(selectionStart=2, selectionEnd=3)", FieldText("Oi, tudo bem", 2, 3).toString())
        assertEquals(
            "Insertion(tries=[Try(path=AT_CURSOR, result=WORKED)], textRead=true)",
            Insertion(listOf(Try(AT_CURSOR, WORKED)), "Oi, tudo bem").toString(),
        )
    }
}

/** A field that behaves as a real one, except in what a test changes. */
private open class FakeField(var text: String, var cursor: Int = text.length) : EditableField {
    override fun inFocus(): Boolean = true

    override fun secret(): Boolean = false

    override fun read(): FieldText? = FieldText(text, cursor, cursor)

    override fun insertAtCursor(text: String): Boolean = type(text)

    override fun replaceText(text: String, cursor: Int): Boolean {
        this.text = text
        this.cursor = cursor
        return true
    }

    override fun paste(text: String): Boolean = type(text)

    protected fun type(typed: String): Boolean {
        text = text.take(cursor) + typed + text.drop(cursor)
        cursor += typed.length
        return true
    }
}

/** Refuses the way at the cursor, ignores the others, and becomes secret after it was used some times. */
private open class SecretField(private val becomesSecretAfter: Int) : FakeField("Oi") {
    val used = mutableListOf<String>()

    override fun secret() = used.size >= becomesSecretAfter

    override fun read() = super.read().also { used += "read" }

    override fun insertAtCursor(text: String) = false.also { used += "insertAtCursor" }

    override fun replaceText(text: String, cursor: Int) = true.also { used += "replaceText" }

    override fun paste(text: String) = true.also { used += "paste" }
}
