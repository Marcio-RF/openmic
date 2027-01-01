package io.github.marciorf.openmic.observation

import androidx.annotation.MainThread
import io.github.marciorf.openmic.core.CallCore
import io.github.marciorf.openmic.core.kinds
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.put

/**
 * The Termo aprendido: observes the field of the last Ditado, one at a time, and
 * gives the core what the user corrected in it. Nothing waits for it, and a
 * failure only means that nothing is learned.
 *
 * The [scope] has a single thread, which also makes the calls.
 */
@MainThread
class Learning(
    private val scope: CoroutineScope,
    private val clock: TimeSource,
    private val call: CallCore,
    /** The Dicionário has a new Termo. */
    private val onLearned: () -> Unit,
    /** Never gets the text of the field, nor a Termo. */
    private val log: (String) -> Unit,
) {
    private class Current(val insertedText: String, val observation: Observation) {
        var job: Job? = null
    }

    private var current: Current? = null

    /** The [insertedText] of a Ditado is in the [field] since now. [textBefore] is what the field showed before it, if it is known. */
    fun start(insertedText: String, textBefore: String?, field: ObservedField) {
        onDitado()
        val started = Current(insertedText, Observation(insertedText, field, clock, textBefore))
        current = started
        started.job = scope.launch {
            val end = try {
                started.observation.run()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                current = null
                log("The field could not be observed: ${error.kinds()}")
                return@launch
            }
            finish(end)
        }
    }

    /** The text of some field, or the field in focus, may have changed. */
    fun onChange() {
        current?.observation?.onChange()
    }

    /** What comes next in the field may be of another Ditado. */
    fun onDitado() = finish(End.ANOTHER_DITADO)

    fun close() = finish(End.SERVICE_OFF)

    private fun finish(end: End) {
        val ended = current ?: return
        current = null
        val observed = ended.observation.endedBy(end)
        log("Stopped looking at the field: $end, ${observed.outcome}")
        observed.corrected?.let { learn(ended.insertedText, it) }
        // It may be in the middle of a look. This is also called from the job itself, so it comes last.
        ended.job?.cancel()
    }

    private fun learn(insertedText: String, corrected: Corrected) {
        scope.launch {
            val asked = clock.markNow()
            try {
                val correction = buildJsonObject {
                    put("insertedText", insertedText)
                    put("fieldTextBefore", corrected.before)
                    put("fieldText", corrected.now)
                }
                val learned = call("observeCorrection", correction).jsonArray.size
                val inserted = wordsIn(insertedText)
                val inField = wordsIn(corrected.now)
                // To know how long a comparison takes on a phone: see `MOST_PAIRS` in `correction.ts`.
                log("Compared $inserted words of the Ditado with $inField of the field in ${asked.elapsedNow().inWholeMilliseconds} ms: learned $learned")
                if (learned > 0) onLearned()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The correction could not be learned: ${error.kinds()}")
            }
        }
    }
}

/** Only for the log: the core has its own idea of a word. */
private fun wordsIn(text: String): Int = text.indices.count { !text[it].isWhitespace() && (it == 0 || text[it - 1].isWhitespace()) }
