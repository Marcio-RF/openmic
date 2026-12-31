package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.widget.WAVE_LEVELS
import io.github.marciorf.openmic.widget.WidgetState
import java.io.IOException
import kotlin.math.ceil
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.DurationUnit
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CompletableJob
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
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

/**
 * The longest recording. The Ditado goes on with what was said until then.
 * Windows has the same limit: see `packages/core/wire/dictation-limits.json`.
 */
internal val LONGEST_RECORDING = 5.minutes

/** How long before that the Widget begins to count down. Also in `dictation-limits.json`. */
internal val COUNTDOWN = 30.seconds

/** How long each step may take. Only something that is stuck gets there. */
private val MICROPHONE_LIMIT = 10.seconds
private val RECORDING_LIMIT = 20.seconds

private val SILENCE = List(WAVE_LEVELS) { 0f }

/**
 * The recording of a [Dictation], from the opening of the microphone to the
 * audio, with what the Widget shows and the sounds. The [scope] is the one of
 * the session.
 */
internal class DictationRecording(
    private val scope: CoroutineScope,
    private val platform: DictationPlatform,
    private val recorder: SpeechRecorder,
    private val clock: TimeSource,
    private val show: (WidgetState) -> Unit,
) {
    /** The last levels of the audio, from 0 (silence) to 1 (loud), from the newest on. */
    private val levels = MutableStateFlow(SILENCE)
    val wave: StateFlow<List<Float>> = levels.asStateFlow()

    /**
     * Records until [stop], or the longest that a recording may be. [onRecording]
     * is called when the microphone opens, unless [stop] came before.
     */
    suspend fun record(stop: CompletableJob, onRecording: () -> Unit): Audio {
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
                onRecording()
                play(Sound.RECORDING_STARTED)
                coroutineScope {
                    val limit = launch {
                        countDown(clock.markNow())
                        stop.complete()
                    }
                    select<Unit> {
                        stop.onJoin {}
                        // It broke before the end.
                        recording.onJoin {}
                    }
                    limit.cancel()
                }
            }
            // Also if it broke, and has what was said until then.
            if (stop.isCompleted || (recording.isCompleted && !recording.isCancelled)) {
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
}
