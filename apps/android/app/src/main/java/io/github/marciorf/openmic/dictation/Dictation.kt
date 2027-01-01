package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.duringDictation
import io.github.marciorf.openmic.widget.Notice
import io.github.marciorf.openmic.widget.Problem
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetState
import io.github.marciorf.openmic.widget.isRecording
import kotlin.math.ceil
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.DurationUnit
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableJob
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// This limit and the next, and the two of `DictationRecording.kt`, are the same on
// Windows. They are also in `packages/core/wire/dictation-limits.json`, with which a
// test of each app compares its own: change the file and both apps. If a phone and a
// PC ever need different values, the limit leaves the file, and the reason goes here.

/** A shorter recording has no word in it. See `dictation-limits.json`. */
internal val SHORTEST_RECORDING = 500.milliseconds

/**
 * A recording that is not even this loud, in dBFS, is taken as silence. It is
 * in `dictation-limits.json`, and `session.rs`, of the Windows app, says when to change it.
 * A silence on a Galaxy S23+ measured -27 to -38, with the touch on the ✓ in it, so
 * this only finds a microphone that hears nothing. The rest is for [Audio.isQuiet].
 */
internal const val SILENCE_THRESHOLD_DB = -55

/** How long the text may take. The core has its own limits, of 72 s at most: see `ANSWER_LIMIT` in `session.rs`. */
private val ANSWER_LIMIT = 80.seconds

/** How long the Widget says that the text went in. The spec has it under 1 s. */
private val DONE_TIME = 800.milliseconds

/** How long the Widget shows a notice: enough to read one line without hurry. */
private val NOTICE_TIME = 4.seconds

/** The field where the user was when a Ditado started. Its text goes there, or to no field. */
interface OriginField {
    /** Whether it is a password or sensitive. */
    fun isSecret(): Boolean

    /** False when the text did not go in, as when the user is no longer in the field. */
    suspend fun insert(text: String): Boolean
}

/** What a Ditado needs of the rest of the app and of Android. */
interface DictationPlatform {
    suspend fun hasKey(): Boolean

    /** Groq does not take the saved key. */
    fun onKeyRefused()

    fun openKeySettings()

    fun mayRecord(): Boolean

    /** Lets the user give the permission. The Ditado has to be started again. */
    fun openMicrophoneSettings()

    /** Whether the user wants the sounds. */
    val hasSounds: Boolean

    /** Returns at once. */
    fun play(sound: Sound)

    /** Null when the user is in no field. */
    fun fieldInFocus(): OriginField?

    /** Leaves the text in the clipboard, for the user to paste. */
    fun copy(text: String)
}

/**
 * The session: one Ditado at a time, from the first touch on the FAB to the
 * text in the field. It takes what happens, in the functions `on…`, and gives
 * what the Widget shows and what the [platform] has to do. The [scope] has a
 * single thread, which also makes the calls. The states and the limits are
 * those of `session.rs`, of the Windows app.
 *
 * The rules that are the same on both are also cases in
 * `packages/core/wire/dictation-session.json`, which a test of each app runs:
 * change the file and both apps. These are different on purpose, and stay out of it:
 * - The keyboard, the place of the FAB and the way to the settings and back are of
 *   Android; the gestures, Esc and the tray, of Windows. Here the error that waits
 *   comes back when the user does. There the Widget stays at rest after the error of the
 *   key, and after the one of the microphone it shows at once the error of an older
 *   audio, if one is kept.
 * - After a notice, if an audio is still kept, the Widget goes back to the error, and
 *   so does a Ditado that starts from there and is cancelled: nothing else leads to
 *   that audio. Windows goes to rest, because its tray has "Tentar de novo".
 * - Once the delivery of a text begins, it is too late to cancel: nothing asks before
 *   the text goes in. On Windows the paste asks first, so it can be cancelled until then.
 * - Only Android tells the core that a recording may have no voice ([Audio.isQuiet]),
 *   because the silence of a phone may be louder than [SILENCE_THRESHOLD_DB].
 * - A key that the system cannot read during the Ditado is an error of the key here,
 *   because the key is read again to tell. On Windows it is "unavailable".
 * - How long each step, the ✓ and a notice may take depends on what each system has to
 *   do, so each app has its own times.
 */
class Dictation(
    private val scope: CoroutineScope,
    private val platform: DictationPlatform,
    recorder: SpeechRecorder,
    private val speechToText: SpeechToText,
    private val clock: TimeSource,
    /** Never gets what was said. */
    private val log: (String) -> Unit,
) {
    private val shown = MutableStateFlow<Widget>(Widget.Hidden(Fab.Reason.SERVICE_OFF))
    val widget: StateFlow<Widget> = shown.asStateFlow()

    private val reported = MutableStateFlow<WidgetState>(WidgetState.Fab)

    /** What the Ditado does, also when no [widget] shows it. */
    val progress: StateFlow<WidgetState> = reported.asStateFlow()

    private val recording = DictationRecording(scope, platform, recorder, clock, ::show)
    val wave: StateFlow<List<Float>> get() = recording.wave

    /** Where the FAB shows, if there is no Ditado. */
    private var resting: Fab = Fab.Hidden(Fab.Reason.SERVICE_OFF)

    /** Where the Widget is. */
    private var place: Fab = resting
    private var state: WidgetState = WidgetState.Fab

    /** The current Ditado, until the Widget no longer tells how it ended. */
    private var current: Job? = null

    /** Completes when the recording in progress has to end. */
    private var stop: CompletableJob = Job()

    /** The last speech whose text did not get to the user, who can try again. */
    private var kept: Kept? = null

    /** An error with nothing to try again. The one of [kept] waits behind it. */
    private var problemWithoutAudio: Problem? = null

    /** The user went from an error to the settings, and the error comes back with the FAB. */
    private var away: Away? = null

    private enum class Away { LEAVING, GONE }

    /** What was recorded, and where its text goes. */
    private class Speech(val audio: Audio, val origin: OriginField?)

    private class Kept(
        val speech: Speech,
        var problem: Problem,
        /** What was made of the speech, if only the way to the user failed. */
        val text: DictationResult.Text?,
    ) {
        /** Until Groq takes requests again. */
        var countdown: Job? = null
    }

    /** The keyboard opened, closed or changed its height, or another field got the focus. */
    fun onFab(resting: Fab) {
        this.resting = resting
        if (away == Away.LEAVING && resting is Fab.Hidden) away = Away.GONE
        if (away == Away.GONE && resting is Fab.Shown) {
            away = null
            // Unless a Ditado is about to record.
            if (state == WidgetState.Fab && current?.isActive != true) return rest()
        }
        show(state)
    }

    /** A touch on the FAB, or on the circle in its place: it starts a Ditado, or concludes the recording. */
    fun onTouch() {
        when (state) {
            WidgetState.Recording, is WidgetState.Ending -> onFinish()
            // There is no queue.
            is WidgetState.Processing -> Unit
            // The Widget only waits for the key to be read.
            WidgetState.Fab -> if (current?.isActive != true) start()
            WidgetState.Done, is WidgetState.Told, is WidgetState.Failed -> start()
        }
    }

    /** The ✓. */
    fun onFinish() {
        if (state.isRecording) stop.complete()
    }

    /** The ✕. It leaves no audio, no text and no item in the Histórico. Of another try, the audio is still kept. */
    fun onCancel() {
        if (!state.isRecording && state != WidgetState.Processing(canCancel = true)) return
        // What it leaves behind may take a moment, and the user does not wait for it.
        current?.cancel()
        log("The Ditado was cancelled")
        rest()
    }

    /** The main button of an error. */
    fun onAct() {
        val problem = (state as? WidgetState.Failed)?.problem ?: return
        when (problem.action) {
            Problem.Action.RETRY -> kept?.let { launchDitado { process(it.speech, it.text) } }
            Problem.Action.OPEN_KEY_SETTINGS -> {
                kept?.problem = Problem.KeyRefused(wasInSettings = true)
                leaveFor(platform::openKeySettings)
                rest()
            }
            Problem.Action.OPEN_MICROPHONE_SETTINGS -> {
                problemWithoutAudio = null
                leaveFor(platform::openMicrophoneSettings)
                rest()
            }
            null -> Unit
        }
    }

    /** "Descartar", in an error. */
    fun onDiscard() {
        if (state !is WidgetState.Failed) return
        if (problemWithoutAudio != null) problemWithoutAudio = null else dropKept()
        rest()
    }

    /** Nothing shows an error from now on, so its audio goes too. */
    fun close() {
        current?.cancel()
        dropKept()
    }

    private fun show(state: WidgetState) {
        this.state = state
        reported.value = state
        // The rule of the keyboard only holds at rest.
        place = if (state == WidgetState.Fab) resting else resting.duringDictation(before = place)
        shown.value = when (val place = place) {
            is Fab.Shown -> Widget.Shown(place, state)
            is Fab.Hidden -> Widget.Hidden(place.reason)
        }
    }

    /** Without a Ditado: the FAB, or the error that waits for the user. */
    private fun rest() {
        val problem = problemWithoutAudio ?: kept?.problem
        show(if (problem == null || away != null) WidgetState.Fab else WidgetState.Failed(problem))
    }

    /** The settings must not have the error over them. */
    private fun leaveFor(open: () -> Unit) {
        away = if (resting is Fab.Hidden) Away.GONE else Away.LEAVING
        open()
    }

    private fun start() {
        val resting = resting
        val origin = platform.fieldInFocus()
        // The Widget can be there over a secret field, or after the keyboard closed.
        if (origin?.isSecret() == true || (resting as? Fab.Hidden)?.reason == Fab.Reason.SECRET_FIELD) {
            log("No Ditado starts in a secret field")
            return launchDitado { listOf(WidgetState.Told(Notice.PASSWORD_FIELD)) }
        }
        if (resting !is Fab.Shown) return
        problemWithoutAudio = null
        away = null
        show(WidgetState.Fab)
        stop = Job()
        launchDitado { dictate(stop, origin) }
    }

    /** The [course] gives what the Widget tells at the end, one after the other. */
    private fun launchDitado(course: suspend () -> List<WidgetState>) {
        // Only the time that the Widget still had to tell how the last one ended.
        current?.cancel()
        current = scope.launch {
            for (end in course()) {
                show(end)
                delay(if (end == WidgetState.Done) DONE_TIME else NOTICE_TIME)
            }
            rest()
        }
    }

    private suspend fun dictate(stop: CompletableJob, origin: OriginField?): List<WidgetState> {
        val touched = clock.markNow()
        // The settings say what is wrong with a key that cannot be read.
        if (!hasKey()) {
            leaveFor(platform::openKeySettings)
            return emptyList()
        }
        // The keyboard closed meanwhile, or the user went to a secret field: no Widget would show the recording.
        if (resting !is Fab.Shown) return emptyList()
        if (!platform.mayRecord()) return failed(Problem.Microphone)
        val audio = try {
            recording.record(stop) {
                // What the user says before it is lost.
                log("The Ditado records, ${touched.elapsedNow().inWholeMilliseconds} ms after the touch")
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The Ditado did not record: ${error.kinds()}")
            return failed(if (error is MicrophoneException) Problem.Microphone else Problem.RecordingFailed)
        }
        log("The Ditado recorded ${audio.durationMs} ms, at ${audio.loudnessDb} dB, with ${audio.voicePeriods} periods of a voice")
        audio.cutBy?.let { log("The recording broke before its end: ${it.kinds()}") }
        if (audio.durationMs.milliseconds < SHORTEST_RECORDING || audio.loudnessDb < SILENCE_THRESHOLD_DB) {
            audio.close()
            // Nobody knows what was said in the part that is missing.
            return if (audio.cutBy == null) nothingHeard() else failed(Problem.RecordingFailed)
        }
        return process(Speech(audio, origin))
    }

    private suspend fun hasKey() = attempt("read the key", false) { platform.hasKey() }

    /** Of a new speech, or of the one that is [kept]. Its [text] is only made once. */
    private suspend fun process(speech: Speech, text: DictationResult.Text? = null): List<WidgetState> {
        try {
            if (text != null) return deliver(text, speech)
            show(WidgetState.Processing(canCancel = true))
            // At the limit, the core is told to stop, as when the user cancels.
            val result = attempt("make the text", null) { withTimeoutOrNull(ANSWER_LIMIT) { speechToText.process(speech.audio) } }
            log("The Ditado was answered: $result")
            return when (result) {
                is DictationResult.Text -> if (result.text.isEmpty()) {
                    // Another try would hear the same.
                    if (kept?.speech === speech) dropKept()
                    nothingHeard() + endMissing(speech)
                } else {
                    deliver(result, speech)
                }
                DictationResult.NoConnection -> keep(speech, Problem.NoConnection)
                is DictationResult.RateLimited -> keep(speech, Problem.RateLimited(null), result.retryAfterSeconds?.seconds)
                DictationResult.KeyRefused -> {
                    platform.onKeyRefused()
                    keep(speech, Problem.KeyRefused())
                }
                DictationResult.KeyMissing -> keep(speech, Problem.KeyRefused())
                is DictationResult.Unavailable -> keep(speech, Problem.Unavailable)
                // Of a key that cannot be read, the core only says that it failed.
                null -> keep(speech, if (hasKey()) Problem.Unavailable else Problem.KeyRefused())
            }
        } finally {
            if (kept?.speech !== speech) speech.audio.close()
        }
    }

    /** To the field where the Ditado started, or else to the clipboard. */
    private suspend fun deliver(result: DictationResult.Text, speech: Speech): List<WidgetState> {
        // From here on it is too late to cancel.
        show(WidgetState.Processing(canCancel = false))
        // Only one of them, because this one also says the other.
        val warning = DictationResult.Warning.CLEANUP_UNAVAILABLE.takeIf(result.warnings::contains) ?: result.warnings.firstOrNull()
        if (attempt("insert the text", false) { speech.origin?.insert(result.text) == true }) {
            dropKept()
            val notices = endMissing(speech) + listOfNotNull(warning?.notice).map(WidgetState::Told)
            return notices.ifEmpty { listOf(WidgetState.Done) }
        }
        val isCopied = attempt("copy the text", false) {
            platform.copy(result.text)
            true
        }
        if (!isCopied) return keep(speech, Problem.TextLost, text = result)
        log("The text of the Ditado is in the clipboard")
        dropKept()
        // This warning says that the text was inserted, so the notice of the copy says the rest of it.
        val copied = if (warning == DictationResult.Warning.INSERTED_WITHOUT_CLEANUP) {
            listOf(Notice.COPIED_WITHOUT_CLEANUP)
        } else {
            listOfNotNull(Notice.COPIED, warning?.notice)
        }.map(WidgetState::Told)
        return copied.take(1) + endMissing(speech) + copied.drop(1)
    }

    private val DictationResult.Warning.notice get() = when (this) {
        DictationResult.Warning.INSERTED_WITHOUT_CLEANUP -> Notice.INSERTED_WITHOUT_CLEANUP
        DictationResult.Warning.CLEANUP_UNAVAILABLE -> Notice.CLEANUP_UNAVAILABLE
    }

    private fun endMissing(speech: Speech) =
        if (speech.audio.cutBy == null) emptyList() else listOf(WidgetState.Told(Notice.END_MISSING))

    private fun nothingHeard(): List<WidgetState> {
        log("The Ditado ended: nothing was heard")
        return listOf(WidgetState.Told(Notice.NOTHING_HEARD))
    }

    /** There is no audio of this one. */
    private fun failed(problem: Problem): List<WidgetState> {
        log("The Ditado ended: problem=$problem")
        problemWithoutAudio = problem
        return emptyList()
    }

    /** Keeps the audio in the place of any other, until the user acts or concludes a Ditado. */
    private fun keep(
        speech: Speech,
        problem: Problem,
        limit: Duration? = null,
        text: DictationResult.Text? = null,
    ): List<WidgetState> {
        dropKept(except = speech)
        val now = Kept(speech, problem, text)
        kept = now
        if (limit != null) {
            // At once, so that the minutes are there for the log and the balloon.
            now.countdown = scope.launch(start = CoroutineStart.UNDISPATCHED) {
                countDownLimit(now, clock.markNow() + limit)
            }
        }
        log("The Ditado ended, and its audio is kept: problem=${now.problem}")
        return emptyList()
    }

    private suspend fun countDownLimit(kept: Kept, ends: TimeMark) {
        do {
            val left = -ends.elapsedNow()
            // Rounded up, so that nobody tries again too early.
            val minutes = ceil(left.toDouble(DurationUnit.MINUTES)).toInt().takeIf { it > 0 }
            kept.problem = Problem.RateLimited(minutes)
            if (state is WidgetState.Failed) rest()
            if (minutes != null) delay(left - (minutes - 1).minutes)
        } while (minutes != null)
    }

    private fun dropKept(except: Speech? = null) {
        val kept = kept ?: return
        kept.countdown?.cancel()
        if (kept.speech !== except) kept.speech.audio.close()
        this.kept = null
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
