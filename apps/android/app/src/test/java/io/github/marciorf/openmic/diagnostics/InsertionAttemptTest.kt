package io.github.marciorf.openmic.diagnostics

import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.field.Insertion
import io.github.marciorf.openmic.field.Insertion.Result.REFUSED
import io.github.marciorf.openmic.field.Insertion.Result.WORKED
import io.github.marciorf.openmic.field.Insertion.Try
import io.github.marciorf.openmic.field.InsertionPath.AT_CURSOR
import io.github.marciorf.openmic.field.InsertionPath.REPLACE_TEXT
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InsertionAttemptTest {
    private val field = FocusedField("com.example.app")
    private val attempt = InsertionAttempt(
        app = "com.example.app",
        finishedAt = NOW,
        insertion = Insertion(listOf(Try(AT_CURSOR, REFUSED), Try(REPLACE_TEXT, WORKED)), "Até amanhã"),
    )

    @Test
    fun `it counts the changes of the field and keeps the latest text, and the text of the insertion stays`() {
        val followed = attempt
            .follow(field, "Até amanhã", NOW + 100)
            ?.follow(field, "Até manhã", NOW + 2_000)
            ?.follow(field, "Até de manhã", NOW + 3_000)

        assertEquals(attempt.copy(changes = 2, latestText = "Até de manhã"), followed)
        assertEquals("Até amanhã", followed?.insertion?.text)
    }

    @Test
    fun `a change that cannot be read keeps the latest text`() {
        assertEquals(attempt, attempt.follow(field, null, NOW + 100))
    }

    @Test
    fun `it stops 30 seconds after the insertion`() {
        assertEquals(1, attempt.follow(field, "Até", NOW + 30_000)?.changes)
        assertNull(attempt.follow(field, "Até", NOW + 30_001))
    }

    @Test
    fun `it stops when the field loses the focus or becomes secret`() {
        assertNull(attempt.follow(null, "Até", NOW + 100))
        assertNull(attempt.follow(field.copy(password = true), "segredo", NOW + 100))
    }

    @Test
    fun `the log has the app and the ways that were tried, and never the text`() {
        assertEquals(
            "InsertionAttempt(app=com.example.app, tries=[AT_CURSOR=REFUSED, REPLACE_TEXT=WORKED], textRead=true)",
            attempt.toString(),
        )
    }

    private companion object {
        const val NOW = 1_767_323_045_000
    }
}
