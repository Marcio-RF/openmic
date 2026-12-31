package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.HttpBody
import io.github.marciorf.openmic.core.HttpPort
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.StoragePort
import io.github.marciorf.openmic.core.coreBundle
import io.github.marciorf.openmic.core.settingsIn
import io.github.marciorf.openmic.core.wire
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the real core, and Groq in memory. */
class CoreSpeechToTextTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val documents = ConcurrentHashMap<String, JsonElement>()
    private val requests = ConcurrentLinkedQueue<HttpRequest>()
    private val logged = ConcurrentLinkedQueue<String>()

    @After
    fun close() = scope.cancel()

    @Test
    fun `every result of the core is understood`() = test {
        val results = wire("dictation-result.json").mapValues { (_, result) ->
            CoreSpeechToText(scope, logged::add) { _, _, _ -> result }.process(audio)
        }

        assertEquals(
            mapOf(
                "text" to DictationResult.Text(
                    "Olá! Tudo certo?",
                    listOf(DictationResult.Warning.INSERTED_WITHOUT_CLEANUP),
                    1_767_323_045_000,
                ),
                "no-connection" to DictationResult.NoConnection,
                "rate-limited" to DictationResult.RateLimited(120.0),
                "key-refused" to DictationResult.KeyRefused,
                "key-missing" to DictationResult.KeyMissing,
                "unavailable" to DictationResult.Unavailable(503),
            ),
            results,
        )
    }

    @Test
    fun `the text of a result is not in what a log would show of it`() {
        val result = DictationResult.Text(SAID, historyId = 7)

        assertFalse("$result", SAID in "$result")
    }

    @Test
    fun `the core gets the reference and the duration, and Groq the file`() = test {
        val result = withCore { answer(it) }.process(audio)

        assertEquals(CLEANED, (result as DictationResult.Text).text)
        val transcription = requests.first { it.body is HttpBody.Multipart }
        assertEquals("recording-7", (transcription.body as HttpBody.Multipart).parts.single { it.fileRef != null }.fileRef)
        assertEquals(1, history().size)
        assertEquals(result.historyId, history().single())
    }

    @Test
    fun `of a quiet recording, a text that Groq invented is no text, and is not in the Histórico`() = test {
        val invented = "e aí"
        for ((audio, expected) in listOf(audio to invented, quietAudio to "")) {
            open?.close()
            documents.clear()

            // There is no Limpeza, so that the text is the one that was heard.
            val result = withCore { request ->
                if (request.body is HttpBody.Multipart) {
                    response("""{"text":" $invented","segments":[{"avg_logprob":-0.89}]}""")
                } else {
                    HttpResult.NetworkError
                }
            }.process(audio)

            assertEquals(expected, (result as DictationResult.Text).text)
            assertEquals(if (expected.isEmpty()) 0 else 1, history().size)
        }
    }

    @Test
    fun `a Ditado cancelled while Groq transcribes asks nothing more and leaves nothing in the Histórico`() = test {
        val asked = CompletableDeferred<Unit>()
        val transcribed = CompletableDeferred<Unit>()
        val ended = CompletableDeferred<Throwable?>()
        val core = core { request ->
            if (request.body is HttpBody.Multipart) {
                asked.complete(Unit)
                transcribed.await()
            }
            answer(request)
        }
        val speechToText = CoreSpeechToText(scope, logged::add) { operation, input, isCancelled ->
            runCatching { core.call(operation, input, isCancelled) }
                .also { if (operation == "processDictation") ended.complete(it.exceptionOrNull()) }
                .getOrThrow()
        }

        val process = async { speechToText.process(audio) }
        asked.await()
        process.cancelAndJoin()
        transcribed.complete(Unit)

        assertTrue("${ended.await()}", "DictationCancelled" in "${ended.await()}")
        assertEquals(1, requests.count { it.body != null })
        assertEquals(emptyList<Long>(), history())
    }

    @Test
    fun `a Ditado cancelled after the core answered is deleted from the Histórico`() = test {
        val answered = CompletableDeferred<Unit>()
        val goOn = CompletableDeferred<Unit>()
        val deleted = CompletableDeferred<Unit>()
        val core = core { answer(it) }
        val speechToText = CoreSpeechToText(scope, logged::add) { operation, input, isCancelled ->
            core.call(operation, input, isCancelled).also {
                if (operation == "deleteHistoryItem") deleted.complete(Unit)
                if (operation == "processDictation") {
                    answered.complete(Unit)
                    goOn.await()
                }
            }
        }

        val process = async { speechToText.process(audio) }
        answered.await()
        assertEquals(1, history(core).size)
        process.cancelAndJoin()
        goOn.complete(Unit)

        deleted.await()
        assertEquals(emptyList<Long>(), history(core))
    }

    @Test
    fun `an item that cannot be deleted is logged without what was said`() = test {
        val goOn = CompletableDeferred<Unit>()
        val started = CompletableDeferred<Unit>()
        val tried = CompletableDeferred<Unit>()
        val speechToText = CoreSpeechToText(scope, { logged += it; tried.complete(Unit) }) { operation, _, _ ->
            if (operation == "deleteHistoryItem") error("Unexpected JSON: $SAID")
            started.complete(Unit)
            goOn.await()
            wire("dictation-result.json").getValue("text")
        }

        val process = async { speechToText.process(audio) }
        started.await()
        process.cancelAndJoin()
        goOn.complete(Unit)

        tried.await()
        assertTrue("$logged", "IllegalStateException" in logged.single())
        assertFalse("$logged", SAID in logged.single())
    }

    @Test
    fun `the core says whether the user wants the sounds, which are on by default`() = test {
        val core = core { answer(it) }
        assertEquals(true, settingsIn(core.call("settings")).sounds)

        core.call("changeSettings", buildJsonObject { put("sounds", false) })

        assertEquals(false, settingsIn(core.call("settings")).sounds)
    }

    private var open: Core? = null

    private suspend fun core(send: suspend (HttpRequest) -> HttpResult): Core {
        val http = object : HttpPort {
            override suspend fun send(request: HttpRequest): HttpResult {
                requests += request
                return send(request)
            }
        }
        val storage = object : StoragePort {
            override suspend fun read(name: String) = documents[name] ?: JsonNull

            override suspend fun write(name: String, document: JsonElement) {
                documents[name] = document
            }
        }
        return Core.load(coreBundle, Ports(http, storage, { 1_767_323_045_000 }, { "pt-BR" })).also { open = it }
    }

    private suspend fun withCore(send: suspend (HttpRequest) -> HttpResult): SpeechToText =
        CoreSpeechToText(scope, logged::add, core(send)::call)

    /** The items that the core has, by their numbers. */
    private suspend fun history(core: Core = open!!): List<Long> =
        core.call("history").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.long }

    private fun answer(request: HttpRequest): HttpResult = when (request.body) {
        null -> HttpResult.NetworkError
        is HttpBody.Multipart -> response("""{"text":"$SAID","language":"Portuguese"}""")
        is HttpBody.Json -> response("""{"choices":[{"message":{"content":"$CLEANED"},"finish_reason":"stop"}]}""")
    }

    private fun response(body: String) = HttpResult.Response(200, emptyMap(), body)

    private fun test(block: suspend CoroutineScope.() -> Unit) = runBlocking {
        try {
            withTimeout(10_000) { block() }
        } finally {
            open?.close()
        }
    }

    private companion object {
        val audio = Audio(File("recording-7"), 4_200, loudnessDb = -30, voicePeriods = 30)
        val quietAudio = Audio(File("recording-8"), 4_200, loudnessDb = -33, voicePeriods = 2)
        const val SAID = "hum a reunião é na quinta"
        const val CLEANED = "A reunião é na quinta."
    }
}
