package io.github.marciorf.openmic.observation

import io.github.marciorf.openmic.field.FieldText
import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.observation.End.FIELD_EMPTIED
import io.github.marciorf.openmic.observation.End.FOCUS_LEFT
import io.github.marciorf.openmic.observation.End.NOT_READABLE
import io.github.marciorf.openmic.observation.End.NO_LEARNING
import io.github.marciorf.openmic.observation.End.OWN_APP
import io.github.marciorf.openmic.observation.End.SECRET_FIELD
import io.github.marciorf.openmic.observation.End.TIME_OVER
import io.github.marciorf.openmic.observation.Outcome.CORRECTED
import io.github.marciorf.openmic.observation.Outcome.DROPPED
import io.github.marciorf.openmic.observation.Outcome.HALF_TYPED
import io.github.marciorf.openmic.observation.Outcome.NOT_SETTLED
import io.github.marciorf.openmic.observation.Outcome.UNCHANGED
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.testTimeSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BEFORE = "Oi, Caelite"
private const val AFTER = "Oi, Kaelith"

@OptIn(ExperimentalCoroutinesApi::class)
class ObservationTest {
    /** How the observation ended, with the text that goes to the core, and when. */
    private data class Ended(val end: End, val outcome: Outcome, val now: String?, val at: Long)

    /** The field has [before] at first, and then what each step gives at its time. */
    private class Field(private val scope: TestScope, before: Look) : ObservedField {
        var content = before
        val looks = mutableListOf<Long>()

        override suspend fun look() = content.also { looks += scope.currentTime }
    }

    private fun text(text: String, cursor: Int = text.length) = Look.Text(FieldText(text, cursor, cursor))

    private fun TestScope.follow(
        field: Field,
        vararg steps: Pair<Long, Look>,
        sendsEvents: Boolean = true,
        inserted: String = "Caelite",
        beforeDitado: String? = null,
    ): suspend () -> Pair<Ended, Corrected?> {
        val observation = Observation(inserted, field, testTimeSource, beforeDitado)
        for ((at, content) in steps) {
            backgroundScope.launch {
                delay(at)
                field.content = content
                if (sendsEvents) observation.onChange()
            }
        }
        val running = async { observation.run() to currentTime }
        return {
            val (end, at) = running.await()
            val observed = observation.endedBy(end)
            Ended(end, observed.outcome, observed.corrected?.now, at) to observed.corrected
        }
    }

    private fun TestScope.fieldWith(before: String) = Field(this, text(before))

    private fun observed(
        vararg steps: Pair<Long, Look>,
        sendsEvents: Boolean = true,
        before: String = BEFORE,
        beforeDitado: String? = null,
    ): Ended {
        var ended: Ended? = null
        runTest { ended = follow(fieldWith(before), *steps, sendsEvents = sendsEvents, beforeDitado = beforeDitado)().first }
        return checkNotNull(ended)
    }

    private val left = Look.Over(FOCUS_LEFT)

    @Test
    fun `the corrected text comes at once when the focus leaves the field`() {
        assertEquals(Ended(FOCUS_LEFT, CORRECTED, AFTER, 6_000), observed(3_000L to text(AFTER), 6_000L to left))
    }

    @Test
    fun `the text before is that of right after the insertion`() = runTest {
        val (_, corrected) = follow(fieldWith(BEFORE), 2_000L to text("Oi, Zoraide"), 5_000L to text(AFTER))()

        assertEquals(BEFORE, corrected?.before)
        assertEquals(AFTER, corrected?.now)
    }

    @Test
    fun `it ends after 30 seconds, with what it has`() {
        val (end, outcome, now, at) = observed(28_000L to text(AFTER), 31_000L to text("Oi, Zoraide"))

        assertEquals(Triple(TIME_OVER, CORRECTED, AFTER), Triple(end, outcome, now))
        assertTrue("$at", at in 30_000L..30_500L)
    }

    @Test
    fun `an app that sends no events is still followed`() {
        val (end, _, now, at) = observed(3_000L to text(AFTER), 9_000L to left, sendsEvents = false)

        assertEquals(FOCUS_LEFT to AFTER, end to now)
        assertTrue("$at", at in 9_000L..11_000L)
    }

    @Test
    fun `a text that did not change tells nothing`() {
        assertEquals(Ended(FOCUS_LEFT, UNCHANGED, null, 3_000), observed(3_000L to left))
        // Nor one that is again as it was.
        assertEquals(Ended(FOCUS_LEFT, UNCHANGED, null, 9_000), observed(3_000L to text(AFTER), 6_000L to text(BEFORE), 9_000L to left))
    }

    @Test
    fun `a word that is half typed is never told`() {
        // The user stops to think, and leaves right after the last letter.
        for ((first, second) in listOf("Oi, Kae" to "Oi, Kaelit", "Oi, lith" to "Oi, Kaelith")) {
            val ended = observed(2_000L to text(first), 5_000L to text(second), 5_500L to left)
            assertEquals(Ended(FOCUS_LEFT, HALF_TYPED, null, 5_500), ended)
        }
    }

    @Test
    fun `a text that did not stay still for long enough is not told`() {
        for (pause in listOf(450L, 750L)) {
            val ended = observed(5_000L to text("Oi, Kae"), 5_000L + pause to left)
            assertEquals("$pause", NOT_SETTLED to null, ended.outcome to ended.now)
        }
        assertEquals(CORRECTED, observed(5_000L to text(AFTER), 6_250L to left).outcome)
    }

    @Test
    fun `a corrected word is told even if the user goes on writing`() {
        for (more in listOf("Oi, Kaelith, tudo", "Oi, Kaelith tu", "E a Oi, Kaelith")) {
            assertEquals(more, AFTER, observed(2_000L to text(AFTER), 5_000L to text(more), 5_500L to left).now)
        }
    }

    @Test
    fun `a message that was sent tells what it had`() {
        for (empty in listOf("", "\n", "\u200b ")) {
            val ended = observed(2_000L to text(AFTER), 5_000L to text(empty), 6_000L to text("Outra mensagem"))
            assertEquals(Ended(FIELD_EMPTIED, CORRECTED, AFTER, 5_000), ended)
        }
    }

    @Test
    fun `a message that was sent tells what it had, when the field shows its hint as a text`() {
        // The app does not say that it is a hint. Nor where the cursor is, in the first two.
        for (cursor in listOf(-1, 8)) {
            val ended = observed(2_000L to text(AFTER), 5_000L to text("Mensagem", cursor), beforeDitado = "Mensagem")
            assertEquals("$cursor", Ended(FIELD_EMPTIED, CORRECTED, AFTER, 5_000), ended)
        }
        // There was a text before the Ditado, so the hint was never seen.
        val ended = observed(2_000L to text(AFTER), 5_000L to text("Mensagem", 0), beforeDitado = "Oi, ")
        assertEquals(Ended(FIELD_EMPTIED, CORRECTED, AFTER, 5_000), ended)
    }

    @Test
    fun `to delete the whole word and write it again is not to send the message`() {
        val ended = observed(2_000L to text("Oi, "), 5_000L to text(AFTER), 8_000L to left, beforeDitado = "Oi, ")
        assertEquals(Ended(FOCUS_LEFT, CORRECTED, AFTER, 8_000), ended)
    }

    @Test
    fun `another word in the place of the only one is a correction, wherever the cursor is`() {
        for (cursor in listOf(-1, 3, 7)) {
            val ended = observed(2_000L to text("Kaelith", cursor), 5_000L to left, before = "Caelite", beforeDitado = "")
            assertEquals("$cursor", Ended(FOCUS_LEFT, CORRECTED, "Kaelith", 5_000), ended)
        }
        // Nor does a cursor that is always at the start say anything.
        runTest {
            val (ended) = follow(Field(this, text("Caelite", 0)), 2_000L to text("Kaelith", 0), 5_000L to left, beforeDitado = "")()
            assertEquals(Ended(FOCUS_LEFT, CORRECTED, "Kaelith", 5_000), ended)
        }
        // With the cursor at the start, what it still has in common tells that it is no hint.
        assertEquals(AFTER, observed(2_000L to text(AFTER, 0), 5_000L to left).now)
    }

    @Test
    fun `a field that cannot be read, or that must not be, tells nothing of what was there before`() {
        for (end in listOf(NOT_READABLE, SECRET_FIELD, NO_LEARNING, OWN_APP)) {
            val ended = observed(2_000L to text(AFTER), 5_000L to Look.Over(end), 6_000L to text("Outra"))
            assertEquals(Ended(end, DROPPED, null, 5_000), ended)
        }
    }

    @Test
    fun `what it has when something else ends it still counts, unless the service stopped`() = runTest {
        val field = fieldWith(BEFORE)
        val observation = Observation("Caelite", field, testTimeSource)
        val running = launch { observation.run() }
        delay(2_000)
        field.content = text(AFTER)
        observation.onChange()
        delay(2_000)
        running.cancel()

        assertEquals(AFTER, observation.endedBy(End.ANOTHER_DITADO).corrected?.now)
        assertNull(observation.endedBy(End.SERVICE_OFF).corrected)
    }

    @Test
    fun `before the first look there is nothing to tell`() = runTest {
        val observed = Observation("Caelite", fieldWith(BEFORE), testTimeSource).endedBy(End.ANOTHER_DITADO)

        assertEquals(UNCHANGED, observed.outcome)
        assertNull(observed.corrected)
    }

    @Test
    fun `many changes together cause few looks, and a still field even fewer`() = runTest {
        val typing = fieldWith(BEFORE)
        val letters = (0L until 100L).map { 2_000L + it * 50 to text("$BEFORE $it") }
        follow(typing, *letters.toTypedArray(), 7_500L to left)()
        val gaps = typing.looks.zipWithNext { one, other -> other - one }
        assertTrue("$gaps", gaps.min() >= 400)

        val still = fieldWith(BEFORE)
        follow(still, 2_000L to text(BEFORE))()
        assertTrue("${still.looks}", still.looks.size in 10..18)
    }

    @Test
    fun `of a long field only the whole words around the insertion are told, wherever the cursor goes`() = runTest {
        // 8,000 characters before and as many after.
        val around = "palavra ".repeat(1_000)
        fun long(text: String, cursor: Int) = text("$around$text $around", cursor)
        // At the end of the insertion, somewhere else, and when the field does not tell.
        for (cursor in listOf(around.length + 7, 3, -1)) {
            val field = Field(this, long("Caelite", cursor))

            val (ended, corrected) = follow(field, 3_000L to long("Caelite", 0), 5_000L to long("Kaelith", 9), 9_000L to left)()

            assertEquals(CORRECTED, ended.outcome)
            for ((text, name) in listOf(corrected!!.before to "Caelite", corrected.now to "Kaelith")) {
                assertTrue("${text.length}", text.length in 585..607)
                assertEquals(setOf("palavra", name), text.split(" ").toSet())
            }
        }
    }

    @Test
    fun `when the app changed the inserted text, it is looked for before the cursor`() = runTest {
        val around = "palavra ".repeat(1_000)
        fun long(text: String) = text("$around$text $around", around.length + text.length)
        val inserted = "Caelite\nchegou"

        val (_, corrected) = follow(Field(this, long("Caelite chegou")), 3_000L to long("Kaelith chegou"), 9_000L to left, inserted = inserted)()

        assertTrue("${corrected?.now}", corrected?.now.orEmpty().contains("palavra Kaelith chegou palavra"))
    }

    @Test
    fun `the first and the last word of the field are not left out`() = runTest {
        val long = "palavra ".repeat(1_000).trim()

        assertTrue(follow(Field(this, text("Caelite $long", 7)), 3_000L to text("Kaelith $long"), 9_000L to left)().first.now.orEmpty().startsWith("Kaelith palavra"))
        assertTrue(follow(Field(this, text("$long Caelite")), 3_000L to text("$long Kaelith"), 9_000L to left)().first.now.orEmpty().endsWith("palavra Kaelith"))
    }

    @Test
    fun `moving the cursor in a long field is no change`() = runTest {
        val long = (0..4_000).joinToString(" ") { "palavra$it" }

        val (ended, _) = follow(Field(this, text(long, 20_000)), 3_000L to text(long, 9_000), 9_000L to left)()

        assertEquals(UNCHANGED, ended.outcome)
    }

    @Test
    fun `nothing is told of a text that Android cuts inside or before the inserted one`() = runTest {
        // Chrome gives the first 10,000 bytes, and the cursor of the whole text. Each change moves the cut.
        fun cut(text: String) = text(text.take(10_000), text.length)
        val long = "palavra ".repeat(1_249)
        val dropped = Ended(NOT_READABLE, DROPPED, null, 0)

        val inside = follow(Field(this, cut("${long}Oi, Caelite")), 3_000L to cut("${long.drop(2)}Oi, Caelite"), 9_000L to left, inserted = "Oi, Caelite")
        assertEquals("inside of it", dropped, inside().first.copy(at = 0))

        val later = follow(Field(this, cut("${long.drop(20)}Caelite")), 3_000L to cut("${long}Oi, Caelite"), 9_000L to left)
        assertEquals("only later", dropped, later().first.copy(at = 0))

        val older = "Caelite $long$long"
        val before = follow(Field(this, cut("${older}Caelite")), 3_000L to cut("Kaelith ${older.drop(8)}Caelite"), 9_000L to left)
        assertEquals("the same word was there before", dropped, before().first.copy(at = 0))
    }

    @Test
    fun `a field that got much shorter does no harm`() = runTest {
        val long = "palavra ".repeat(1_000)

        val (ended, _) = follow(Field(this, text("$long Caelite $long", long.length + 8)), 3_000L to text("Oi"), 9_000L to left)()

        assertEquals(Ended(FOCUS_LEFT, CORRECTED, "", 9_000), ended.copy(at = 9_000))
    }

    @Test
    fun `a secret field, one that asks not to learn, and a page without its field are not read`() {
        val app = "com.example.app"
        for ((field, end) in listOf(
            FocusedField(app, password = true) to SECRET_FIELD,
            FocusedField(app, sensitive = true) to SECRET_FIELD,
            FocusedField(app, editorInputType = 0x81) to SECRET_FIELD,
            FocusedField(app, noLearning = true) to NO_LEARNING,
            FocusedField(app, editable = false, editorInputType = 1) to NOT_READABLE,
        )) {
            assertEquals(Look.Over(end), lookAt(field, OWN) { throw AssertionError("it was read: $end") })
        }
        assertEquals(Look.Over(NOT_READABLE), lookAt(FocusedField(app), OWN) { null })
        assertEquals("Oi", (lookAt(FocusedField(app), OWN) { FieldText("Oi") } as Look.Text).field.text)
    }

    @Test
    fun `nothing is learned from a field of OpenMic itself, and it is not read`() {
        assertEquals(Look.Over(OWN_APP), lookAt(FocusedField(OWN), OWN) { FieldText("Kaelith") })
    }

    private companion object {
        const val OWN = "com.example.openmic"
    }
}
