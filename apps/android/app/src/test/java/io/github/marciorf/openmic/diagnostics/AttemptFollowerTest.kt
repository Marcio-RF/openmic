package io.github.marciorf.openmic.diagnostics

import io.github.marciorf.openmic.field.EditableField
import io.github.marciorf.openmic.field.FieldText
import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.field.Insertion
import io.github.marciorf.openmic.field.Insertion.Result.WORKED
import io.github.marciorf.openmic.field.Insertion.Try
import io.github.marciorf.openmic.field.InsertionPath.AT_CURSOR
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class AttemptFollowerTest {
    private val follower = AttemptFollower()
    private val field = FakeField("Até amanhã")
    private var focused = FocusedField("com.example.app")
    private val attempt = InsertionAttempt(
        app = "com.example.app",
        finishedAt = System.currentTimeMillis(),
        insertion = Insertion(listOf(Try(AT_CURSOR, WORKED)), "Até amanhã"),
    )

    /** The last attempt is one for the whole app, and so for all the tests. */
    @Before
    fun forget() = follower.forget()

    @Test
    fun `a change of the field counts`() {
        follower.follow(attempt, field) { focused }
        assertEquals(attempt, AttemptFollower.last.value)

        field.text = "Até manhã"
        follower.onTextChanged()

        assertEquals(attempt.copy(changes = 1, latestText = "Até manhã"), AttemptFollower.last.value)
    }

    @Test
    fun `a field that becomes secret leaves nothing of the attempt`() {
        follower.follow(attempt, field) { focused }

        focused = focused.copy(password = true)
        follower.onTextChanged()

        assertNull(AttemptFollower.last.value)
    }

    @Test
    fun `an attempt can be forgotten`() {
        follower.follow(attempt, field) { focused }

        follower.forget()

        assertNull(AttemptFollower.last.value)
    }

    private class FakeField(var text: String) : EditableField {
        override fun inFocus() = true

        override fun secret() = false

        override fun read() = FieldText(text)

        override fun insertAtCursor(text: String) = false

        override fun replaceText(text: String, cursor: Int) = false

        override fun paste(text: String) = false
    }
}
