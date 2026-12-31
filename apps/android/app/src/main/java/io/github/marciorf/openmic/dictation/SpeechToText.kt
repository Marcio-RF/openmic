package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.kinds
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put

/** Turns a recording into the text to insert. */
fun interface SpeechToText {
    /** To cancel it is to cancel the Ditado: no text of it stays in the Histórico. */
    suspend fun process(audio: Audio): DictationResult
}

/** `Core.call`. */
fun interface CoreCall {
    suspend operator fun invoke(operation: String, input: JsonElement, isCancelled: () -> Boolean): JsonElement
}

/** The core does it. The [scope] lives as long as the core, and not only as a Ditado. */
class CoreSpeechToText(
    private val scope: CoroutineScope,
    private val log: (String) -> Unit,
    private val call: CoreCall,
) : SpeechToText {
    override suspend fun process(audio: Audio): DictationResult {
        val isCancelled = AtomicBoolean()
        // Not in the coroutine of the Ditado: who cancels it does not wait for
        // the core, which may still give an answer.
        val answer = scope.async {
            val recording = buildJsonObject {
                put("audioRef", audio.reference)
                put("durationMs", audio.durationMs)
                put("quiet", audio.isQuiet)
            }
            json.decodeFromJsonElement<DictationResult>(call("processDictation", recording, isCancelled::get))
        }
        try {
            return answer.await()
        } catch (error: CancellationException) {
            isCancelled.set(true)
            scope.launch { forget(answer) }
            throw error
        }
    }

    /** The core may have kept the text before it knew. */
    private suspend fun forget(cancelled: Deferred<DictationResult>) {
        // It mostly ends with the error that says that it was cancelled.
        val result = runCatching { cancelled.await() }.getOrNull()
        val historyId = (result as? DictationResult.Text)?.historyId ?: return
        try {
            call("deleteHistoryItem", JsonPrimitive(historyId)) { false }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("A cancelled Ditado stayed in the Histórico: ${error.kinds()}")
        }
    }
}

private val json = Json { ignoreUnknownKeys = true }
