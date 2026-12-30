package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.duringDictation
import io.github.marciorf.openmic.widget.Notice
import io.github.marciorf.openmic.widget.WAVE_LEVELS
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetState
import java.io.IOException
import kotlin.math.ceil
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.DurationUnit
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CompletableJob
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull

/** The longest recording. The Ditado goes on with what was said until then. */
private val LONGEST_RECORDING = 5.minutes

/** How long before that the Widget begins to count down. */
private val COUNTDOWN = 30.seconds

/** A shorter recording has no word in it. */
private val SHORTEST_RECORDING = 500.milliseconds

/**
 * A recording that is not even this loud, in dBFS, is taken as silence. It is
 * the value of `session.rs`, of the Windows app, which says when to change it.
 * It was never measured on a phone: the log has how loud each recording was.
 */
private const val SILENCE_THRESHOLD_DB = -55

/** How long each step may take. Only something that is stuck gets there. */
private val MICROPHONE_LIMIT = 10.seconds
private val RECORDING_LIMIT = 20.seconds

/** The core has its own limits, of 72 s at most: see `ANSWER_LIMIT` in `session.rs`. */
private val ANSWER_LIMIT = 80.seconds

/** How long the Widget says that the text went in. The spec has it under 1 s. */
private val DONE_TIME = 800.milliseconds

/** How long the Widget shows a notice: enough to read one line without hurry. */
private val NOTICE_TIME = 4.seconds

private val SILENCE = List(WAVE_LEVELS) { 0f }

/** Why a Ditado ended without its text in the field. */
enum class DictationProblem {
    MICROPHONE,
    RECORDING_FAILED,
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

    /** Whether the user wants the sounds. */
    val hasSounds: Boolean

    /** Returns at once. */
    fun play(sound: Sound)

    /** Puts the text in the field in focus. False when it did not go in. */
    suspend fun insert(text: String): Boolean

    fun tell(problem: DictationProblem)
}

/**
 * The session: one Ditado at a time, from the first touch on the FAB to the
 * text in the field. It takes what happens, in the functions `on…`, and gives
 * what the Widget shows and what the [platform] has to do. The [scope] has a
 * single thread, which also makes the calls. The states and the limits are
 * those of `session.rs`, of the Windows app.
 */
class Dictation(
    private val scope: CoroutineScope,
    private val platform: DictationPlatform,
    private val recorder: SpeechRecorder,
    private val speechToText: SpeechToText,
    private val clock: TimeSource,
    /** Never gets what was said. */
    private val log: (String) -> Unit,
) {
    private val shown = MutableStateFlow<Widget>(Widget.Hidden(Fab.Reason.SERVICE_OFF))
    val widget: StateFlow<Widget> = shown.asStateFlow()

    /** The last levels of the audio, from 0 (silence) to 1 (loud), from the newest on. */
    private val levels = MutableStateFlow(SILENCE)
    val wave: StateFlow<List<Float>> = levels.asStateFlow()

    /** Where the FAB shows, if there is no Ditado. */
    private var resting: Fab = Fab.Hidden(Fab.Reason.SERVICE_OFF)

    /** Where the Widget is. */
    private var place: Fab = resting
    private var state: WidgetState = WidgetState.Fab

    /** The current Ditado, until the Widget no longer tells how it ended. */
    private var ditado: Job? = null

    /** Completes when the recording in progress has to end. */
    private var stop: CompletableJob = Job()

    private val isRecording get() = state == WidgetState.Recording || state is WidgetState.Ending

    /** The keyboard opened, closed or changed its height, or another field got the focus. */
    fun onFab(resting: Fab) {
        this.resting = resting
        show(state)
    }

    /** A touch on the FAB, or on the circle in its place: it starts a Ditado, or concludes the recording. */
    fun onTouch() {
        when (state) {
            WidgetState.Recording, is WidgetState.Ending -> onFinish()
            // There is no queue.
            is WidgetState.Processing -> Unit
            // The Widget only waits for the key to be read.
            WidgetState.Fab -> if (ditado?.isActive != true) start()
            WidgetState.Done, is WidgetState.Told -> start()
        }
    }

    /** The ✓. */
    fun onFinish() {
        if (isRecording) stop.complete()
    }

    /** The ✕. It leaves no audio, no text and no item in the Histórico. */
    fun onCancel() {
        if (!isRecording && state != WidgetState.Processing(canCancel = true)) return
        // What it leaves behind may take a moment, and the user does not wait for it.
        ditado?.cancel()
        log("The Ditado was cancelled")
        show(WidgetState.Fab)
    }

    private fun show(state: WidgetState) {
        this.state = state
        // The rule of the keyboard only holds at rest.
        place = if (state == WidgetState.Fab) resting else resting.duringDictation(before = place)
        shown.value = when (val place = place) {
            is Fab.Shown -> Widget.Shown(place, state)
            is Fab.Hidden -> Widget.Hidden(place.reason)
        }
    }

    private fun start() {
        // The Widget can be there after the keyboard closed, or over a secret field.
        if (resting !is Fab.Shown) return
        // Only the time that the Widget still had to tell how the last one ended.
        ditado?.cancel()
        show(WidgetState.Fab)
        stop = Job()
        ditado = scope.launch {
            when (val end = dictate(stop)) {
                WidgetState.Done -> tell(end, DONE_TIME)
                is WidgetState.Told -> tell(end, NOTICE_TIME)
                else -> Unit
            }
            show(WidgetState.Fab)
        }
    }

    private suspend fun tell(end: WidgetState, time: Duration) {
        show(end)
        delay(time)
    }

    /** Gives how the Widget tells the end, or null if it goes back to rest. */
    private suspend fun dictate(stop: CompletableJob): WidgetState? {
        val touched = clock.markNow()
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
            record(stop, touched)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The Ditado did not record: ${error.kinds()}")
            return failed(if (error is MicrophoneException) DictationProblem.MICROPHONE else DictationProblem.RECORDING_FAILED)
        }
        val result = audio.use {
            log("The Ditado recorded ${audio.durationMs} ms, at ${audio.loudnessDb} dB")
            if (audio.durationMs.milliseconds < SHORTEST_RECORDING || audio.loudnessDb < SILENCE_THRESHOLD_DB) return nothingHeard()
            attempt("make the text", null) { withTimeoutOrNull(ANSWER_LIMIT) { speechToText.process(audio) } }
        }
        log("The Ditado was answered: $result")
        return when (result) {
            is DictationResult.Text -> insert(result.text)
            DictationResult.KeyMissing -> {
                platform.openKeySettings()
                null
            }
            DictationResult.NoConnection -> failed(DictationProblem.NO_CONNECTION)
            is DictationResult.RateLimited -> failed(DictationProblem.RATE_LIMITED)
            DictationResult.KeyRefused -> failed(DictationProblem.KEY_REFUSED)
            is DictationResult.Unavailable, null -> failed(DictationProblem.UNAVAILABLE)
        }
    }

    private suspend fun insert(text: String): WidgetState? {
        if (text.isEmpty()) return nothingHeard()
        // From here on it is too late to cancel.
        show(WidgetState.Processing(canCancel = false))
        val wentIn = attempt("insert the text", false) { platform.insert(text) }
        return if (wentIn) WidgetState.Done else failed(DictationProblem.NOT_INSERTED)
    }

    private fun nothingHeard(): WidgetState {
        log("The Ditado ended: nothing was heard")
        return WidgetState.Told(Notice.NOTHING_HEARD)
    }

    private fun failed(problem: DictationProblem): WidgetState? {
        log("The Ditado ended: problem=$problem")
        platform.tell(problem)
        return null
    }

    /** Records until [stop], or the longest that a recording may be. */
    private suspend fun record(stop: CompletableJob, touched: TimeMark): Audio {
        val opened = CompletableDeferred<Unit>()
        levels.value = SILENCE
        show(WidgetState.Recording)
        // Not in the coroutine of the Ditado, which does not wait for a
        // microphone that is stuck.
        val recording = scope.async {
            val audio = recorder.record(stop, platform.hasSounds, { opened.complete(Unit) }) { level ->
                levels.update { (listOf(level) + it).take(WAVE_LEVELS) }
            }
            // Nobody gets the audio of what was cancelled meanwhile.
            audio.also { if (!isActive) it.close() }
        }
        try {
            withTimeoutOrNull(MICROPHONE_LIMIT) {
                select<Unit> {
                    opened.onAwait {}
                    stop.onJoin {}
                    recording.onJoin {}
                }
            } ?: throw MicrophoneException(IOException("The microphone did not open in time"))
            if (opened.isCompleted && !stop.isCompleted) {
                // What the user says before it is lost.
                log("The Ditado records, ${touched.elapsedNow().inWholeMilliseconds} ms after the touch")
                play(Sound.RECORDING_STARTED)
                coroutineScope {
                    val limit = launch {
                        countDown(clock.markNow())
                        stop.complete()
                    }
                    select<Unit> {
                        stop.onJoin {}
                        // It broke.
                        recording.onJoin {}
                    }
                    limit.cancel()
                }
            }
            if (stop.isCompleted) {
                show(WidgetState.Processing(canCancel = true))
                play(Sound.RECORDING_FINISHED)
            }
            return withTimeoutOrNull(RECORDING_LIMIT) { recording.await() } ?: throw IOException("The recording did not end in time")
        } catch (error: Throwable) {
            recording.discard()
            throw error
        }
    }

    /** Returns when the recording that [started] then gets to [LONGEST_RECORDING]. */
    private suspend fun countDown(started: TimeMark) {
        while (true) {
            val left = LONGEST_RECORDING - started.elapsedNow()
            if (left <= Duration.ZERO) return
            if (left > COUNTDOWN) {
                delay(left - COUNTDOWN)
                continue
            }
            // Rounded up, so that the last second does not show a zero.
            val secondsLeft = ceil(left.toDouble(DurationUnit.SECONDS)).toInt()
            show(WidgetState.Ending(secondsLeft))
            delay(left - (secondsLeft - 1).seconds)
        }
    }

    /** Leaves nothing of it, also if it only ends later. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private fun Deferred<Audio>.discard() {
        cancel()
        invokeOnCompletion { error -> if (error == null) getCompleted().close() }
    }

    private fun play(sound: Sound) {
        if (platform.hasSounds) platform.play(sound)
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
