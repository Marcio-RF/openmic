package io.github.marciorf.openmic.observation

import io.github.marciorf.openmic.core.CallCore
import io.github.marciorf.openmic.core.Documents
import io.github.marciorf.openmic.core.HttpBody
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.withRealCore
import io.github.marciorf.openmic.dictation.Audio
import io.github.marciorf.openmic.dictation.CoreSpeechToText
import io.github.marciorf.openmic.dictionary.CoreWithTerms
import io.github.marciorf.openmic.dictionary.Term
import io.github.marciorf.openmic.field.FieldText
import java.io.File
import java.io.IOException
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.plus
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.testTimeSource
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LearningTest {
    private val log = mutableListOf<String>()
    private val told = mutableListOf<JsonElement>()
    private var reloads = 0

    /** What the core answers, after it is ready. */
    private var answer: suspend () -> JsonElement = { JsonArray(listOf(JsonObject(emptyMap()))) }
    private val call: CallCore = { operation, input ->
        assertEquals("observeCorrection", operation)
        told += input
        answer()
    }

    private var content: Look = text("Oi, Caelite, tudo bem?")
    private val field = ObservedField { content }

    private fun text(text: String) = Look.Text(FieldText(text))

    /** What is launched begins at once, as in the main thread of the app. */
    private fun TestScope.learning() = Learning(backgroundScope + UnconfinedTestDispatcher(testScheduler), testTimeSource, call, { reloads++ }, log::add)

    private suspend fun Learning.correct() {
        content = text("Oi, Kaelith, tudo bem?")
        onChange()
        delay(2_000)
    }

    private fun correction(inserted: String) = JsonObject(
        mapOf(
            "insertedText" to JsonPrimitive(inserted),
            "fieldTextBefore" to JsonPrimitive("Oi, Caelite, tudo bem?"),
            "fieldText" to JsonPrimitive("Oi, Kaelith, tudo bem?"),
        ),
    )

    @Test
    fun `a correction goes to the core when the field is left, and the Dicionário is read again`() = runTest {
        val learning = learning()
        learning.start("Caelite, tudo", null, field)
        learning.correct()
        assertEquals(emptyList<JsonElement>(), told)

        content = Look.Over(End.FOCUS_LEFT)
        learning.onChange()
        delay(500)

        assertEquals(listOf(correction("Caelite, tudo")), told)
        assertEquals(1, reloads)
        assertEquals(
            listOf(
                "Stopped looking at the field: FOCUS_LEFT, CORRECTED",
                "Compared 2 words of the Ditado with 4 of the field in 0 ms: learned 1",
            ),
            log,
        )
    }

    @Test
    fun `the hint that was in the field before the Ditado does not take the place of the correction`() = runTest {
        val learning = learning()
        learning.start("Caelite", "Mensagem", field)
        learning.correct()

        content = text("Mensagem")
        learning.onChange()
        delay(2_000)

        assertEquals(listOf(correction("Caelite")), told)
        assertEquals("Stopped looking at the field: FIELD_EMPTIED, CORRECTED", log.first())
    }

    @Test
    fun `another Ditado ends the observation at once, with what it has`() = runTest {
        val learning = learning()
        learning.start("Caelite", null, field)
        learning.correct()

        learning.onDitado()

        assertEquals(listOf(correction("Caelite")), told)
        assertEquals("Stopped looking at the field: ANOTHER_DITADO, CORRECTED", log.first())
        learning.onDitado()
        delay(40_000)
        assertEquals("only once", 1, told.size)
        assertEquals(2, log.size)
    }

    @Test
    fun `a field is not read again after its observation ended, and does not end the next one`() = runTest {
        val learning = learning()
        var looks = 0
        learning.start("Caelite", null) { content.also { looks++ } }
        delay(5_000)

        learning.onDitado()
        val before = looks
        learning.start("Vortana", null) { text("Vortana") }
        content = Look.Over(End.FOCUS_LEFT)
        delay(5_000)

        assertEquals(before, looks)
        assertEquals(listOf("Stopped looking at the field: ANOTHER_DITADO, UNCHANGED"), log)
    }

    @Test
    fun `another Ditado does not wait for a look that gets no answer`() = runTest {
        val learning = learning()
        learning.start("Caelite", null) { CompletableDeferred<Look>().await() }

        learning.onDitado()

        assertEquals(listOf("Stopped looking at the field: ANOTHER_DITADO, UNCHANGED"), log)
    }

    @Test
    fun `a new insertion takes the place of the observation before it`() = runTest {
        val learning = learning()
        learning.start("Caelite", null, field)
        learning.correct()

        var looks = 0
        learning.start("Vortana", null) { text("Vortana").also { looks++ } }
        delay(5_000)

        assertEquals(listOf(correction("Caelite")), told)
        assertTrue("$looks", looks > 1)
    }

    @Test
    fun `when the service stops, nothing goes to the core`() = runTest {
        val learning = learning()
        learning.start("Caelite", null, field)
        learning.correct()

        learning.close()
        delay(40_000)

        assertEquals(emptyList<JsonElement>(), told)
        assertEquals(listOf("Stopped looking at the field: SERVICE_OFF, DROPPED"), log)
    }

    @Test
    fun `with nothing learned, the Dicionário is not read again`() = runTest {
        answer = { JsonArray(emptyList()) }
        val learning = learning()
        learning.start("Caelite", null, field)
        learning.correct()
        learning.onDitado()

        assertEquals(0, reloads)
        assertTrue("$log", log.last().endsWith("learned 0"))
    }

    @Test
    fun `a failure of the core or of a look does no harm, and the log does not repeat its message`() = runTest {
        answer = { throw IOException("no space for Kaelith") }
        val learning = learning()
        learning.start("Caelite", null, field)
        learning.correct()
        learning.onDitado()
        assertEquals("The correction could not be learned: IOException", log.last())

        learning.start("Caelite", null) { throw IllegalStateException("Kaelith") }
        assertEquals("The field could not be observed: IllegalStateException", log.last())

        learning.start("Caelite", null, field)
        learning.onDitado()
        assertTrue("$log", log.last().startsWith("Stopped looking at the field: ANOTHER_DITADO"))
    }

    @Test
    fun `with the real core, the Termo is in the settings as learned, and the log has no word of the text`() = CoreWithTerms.test { scope ->
        val learning = Learning(scope, TimeSource.Monotonic, call, { list.reload() }, log::add)
        learning.start("Caelite", null, field)
        delay(100)
        learning.correct()
        learning.onDitado()

        withTimeoutOrNull(WAIT) { while (terms.isNullOrEmpty()) delay(20) }
        assertEquals(listOf(Term("Kaelith", emptyList(), Term.Origin.LEARNED)), terms)
        assertEquals(2, this@LearningTest.log.size + log.size)
        assertTrue("$log", (this@LearningTest.log + log).none { line -> listOf("Caelite", "Kaelith", "tudo").any { it in line } })
    }

    @Test
    fun `with the real core, the next Ditado asks Groq for the learned spelling`() {
        val prompts = mutableListOf<String>()
        val groq = { request: HttpRequest ->
            val body = request.body
            if (body is HttpBody.Multipart) {
                prompts += body.parts.singleOrNull { it.name == "prompt" }?.value.orEmpty()
                HttpResult.Response(200, emptyMap(), """{"text":"Oi","language":"Portuguese"}""")
            } else {
                HttpResult.NetworkError
            }
        }
        withRealCore(Documents(), send = groq) { core ->
            val speechToText = CoreSpeechToText(this, log::add, core::call)
            val audio = Audio(File("recording-7"), 4_200, loudnessDb = -30, voicePeriods = 30)
            val learned = CompletableDeferred<Unit>()
            val learning = Learning(this, TimeSource.Monotonic, { operation, input -> core.call(operation, input) }, { learned.complete(Unit) }, log::add)

            speechToText.process(audio)
            learning.start("Caelite", null, field)
            delay(100)
            learning.correct()
            learning.onDitado()
            withTimeoutOrNull(WAIT) { learned.await() }
            speechToText.process(audio)
        }

        assertEquals("$prompts", listOf(false, true), prompts.map { "Kaelith" in it })
    }

    private companion object {
        /** For the real core. Then the assertion says what is missing. */
        val WAIT = 5.seconds
    }
}
