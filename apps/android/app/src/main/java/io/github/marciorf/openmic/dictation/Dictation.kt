package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.kinds
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableJob
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class DictationState {
    IDLE,

    /** Touched, but the microphone is not open yet. */
    STARTING,

    RECORDING,

    /** From the end of the speech until the text is in the field. */
    PROCESSING,
}

/** Why a Ditado ended without its text in the field. */
enum class DictationProblem {
    MICROPHONE,
    RECORDING_FAILED,
    NOTHING_HEARD,
    NO_CONNECTION,
    RATE_LIMITED,
    KEY_REFUSED,
    UNAVAILABLE,
    NOT_INSERTED,
}

/** What a Ditado needs of the rest of the app and of Android. */
interface DictationPlatform {
    suspend fun hasKey(): Boolean

    fun openKeySettings()

    fun mayRecord(): Boolean

    /** Lets the user give the permission. The Ditado has to be started again. */
    fun askForMicrophone()

    /** Puts the text in the field in focus. False when it did not go in. */
    suspend fun insert(text: String): Boolean

    fun tell(problem: DictationProblem)
}

/**
 * One Ditado at a time, from the first touch on the FAB to the text in the
 * field. The [scope] has a single thread, which also makes the calls.
 */
class Dictation(
    private val scope: CoroutineScope,
    private val platform: DictationPlatform,
    private val recorder: Recorder,
    private val speechToText: SpeechToText,
    /** Never gets what was said. */
    private val log: (String) -> Unit,
) {
    private val current = MutableStateFlow(DictationState.IDLE)
    val state: StateFlow<DictationState> = current.asStateFlow()

    private var ditado: Job? = null

    /** Completes when the user concludes the recording in progress. */
    private var stop: CompletableJob = Job()

    /** The first touch starts, and the second concludes. While there is nothing to conclude, it does nothing. */
    fun onFabClick() {
        when (current.value) {
            DictationState.IDLE -> start()
            DictationState.RECORDING -> stop.complete()
            DictationState.STARTING, DictationState.PROCESSING -> Unit
        }
    }

    /** Leaves no audio, no text and no item in the Histórico. Nothing, if there is no Ditado. */
    fun cancel() {
        ditado?.cancel()
    }

    private fun start() {
        stop = Job()
        current.value = DictationState.STARTING
        ditado = scope.launch {
            try {
                dictate()?.let(platform::tell)
            } finally {
                current.value = DictationState.IDLE
            }
        }
    }

    /** Gives why the text is not in the field, unless a screen that opened says it. */
    private suspend fun dictate(): DictationProblem? {
        val touched = TimeSource.Monotonic.markNow()
        // The settings say what is wrong with a key that cannot be read.
        if (!attempt("read the key", false) { platform.hasKey() }) {
            platform.openKeySettings()
            return null
        }
        if (!platform.mayRecord()) {
            platform.askForMicrophone()
            return null
        }
        val audio = try {
            recorder.record(stop) {
                current.value = DictationState.RECORDING
                // What the user says before it is lost.
                log("The Ditado records, ${touched.elapsedNow().inWholeMilliseconds} ms after the touch")
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The Ditado did not record: ${error.kinds()}")
            return if (error is MicrophoneException) DictationProblem.MICROPHONE else DictationProblem.RECORDING_FAILED
        }
        current.value = DictationState.PROCESSING
        val result = audio.use {
            log("The Ditado recorded ${audio.durationMs} ms")
            attempt("make the text", null) { speechToText.process(audio) }
        }
        return when (result) {
            is DictationResult.Text -> insert(result.text)
            DictationResult.KeyMissing -> {
                platform.openKeySettings()
                null
            }
            DictationResult.NoConnection -> DictationProblem.NO_CONNECTION
            is DictationResult.RateLimited -> DictationProblem.RATE_LIMITED
            DictationResult.KeyRefused -> DictationProblem.KEY_REFUSED
            is DictationResult.Unavailable, null -> DictationProblem.UNAVAILABLE
        }.also { log("The Ditado ended: $result, problem=$it") }
    }

    private suspend fun insert(text: String): DictationProblem? = when {
        text.isEmpty() -> DictationProblem.NOTHING_HEARD
        attempt("insert the text", false) { platform.insert(text) } -> null
        else -> DictationProblem.NOT_INSERTED
    }

    private suspend fun <T> attempt(step: String, otherwise: T, action: suspend () -> T): T = try {
        action()
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        log("The Ditado could not $step: ${error.kinds()}")
        otherwise
    }
}
