package io.github.marciorf.openmic.dictation

import java.io.File
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How many samples there are in a second, of 16 bits and one channel. */
const val SAMPLE_RATE = 16_000

/** Hears at [SAMPLE_RATE], in one channel. */
fun interface Microphone {
    /** Throws when Android does not give the microphone. */
    fun open(): Capture
}

/** The microphone while it is open. */
interface Capture : AutoCloseable {
    /** Waits for what comes next, and gives how many samples it put at the start of [samples]. Throws when there is no more. */
    fun read(samples: ShortArray): Int

    /** Makes a [read] that waits return, from any thread. Only [close], after it, frees the microphone. */
    fun stop()
}

/** The microphone did not open. */
class MicrophoneException(cause: Exception) : Exception(cause)

/**
 * A recording with fewer periods of a voice than this may be a silence. On a
 * Galaxy S23+, most silences and whispers had none, a short word in a normal
 * voice ("sim", "ok") 3 to 6, and a sentence 43 or more. So the level does not
 * tell a whisper from a silence, and the core decides by what Groq heard. It
 * cannot do that for a short word, which must not get here as quiet.
 *
 * Windows does not have this rule, so it is not in `dictation-limits.json`. It was
 * measured only on that phone, and it leaves out the touch on the ✓, which a PC does
 * not have.
 */
private const val PERIODS_OF_A_VOICE = 3

/** A finished recording: a WAV file, which closing deletes. */
class Audio(
    private val file: File,
    val durationMs: Long,
    /** How loud the voice got, in dBFS. */
    val loudnessDb: Int,
    /** How many periods of the recording are as loud as a normal voice: see [Meter.voicePeriods]. */
    val voicePeriods: Int,
    /** Why the recording has no end, if it broke before that. */
    val cutBy: Exception? = null,
) : AutoCloseable {
    /** What the core calls it. The HTTP adapter finds the file by it. */
    val reference: String get() = file.name

    /** Whether it may have no voice. */
    val isQuiet: Boolean get() = voicePeriods < PERIODS_OF_A_VOICE

    override fun close() {
        file.delete()
    }
}

/** Records the speech of a Ditado. */
interface SpeechRecorder {
    /**
     * Records until [stop] completes, and calls [onStarted] once the microphone
     * is open and [onLevel] 20 times a second, from 0 (silence) to 1 (loud).
     * Both come in any thread. If it breaks before that, the audio has what was
     * heard until then. Nothing of the recording is left if this throws or is
     * cancelled.
     */
    suspend fun record(
        stop: Job,
        /** Whether the app makes a sound when the recording starts. */
        hasSound: Boolean,
        onStarted: () -> Unit,
        onLevel: (Float) -> Unit,
    ): Audio
}

/** Records in a temporary file in [folder]: WAV, 16 kHz, mono. */
class Recorder(private val folder: File, private val microphone: Microphone) : SpeechRecorder {
    private val lastId = AtomicLong()

    override suspend fun record(stop: Job, hasSound: Boolean, onStarted: () -> Unit, onLevel: (Float) -> Unit): Audio {
        val file = File(folder, "recording-${lastId.incrementAndGet()}")
        val meter = Meter(hasSound)
        try {
            val (samples, cutBy) = withContext(Dispatchers.IO) {
                write(file, stop, onStarted) { samples, count -> meter.push(samples, count, onLevel) }
            }
            return Audio(file, samples * 1000 / SAMPLE_RATE, meter.loudnessDb, meter.voicePeriods, cutBy)
        } catch (error: Throwable) {
            // Also when it is cancelled after the last sample.
            file.delete()
            throw error
        }
    }

    /** Gives how many samples the file has, and what broke the recording, if anything did. */
    private suspend fun write(file: File, stop: Job, onStarted: () -> Unit, onHeard: (ShortArray, Int) -> Unit): Pair<Long, Exception?> {
        val capture = try {
            microphone.open()
        } catch (error: Exception) {
            throw MicrophoneException(error)
        }
        return capture.use {
            folder.mkdirs()
            stoppedByCancel(capture) {
                WavFile(file).use { wav ->
                    onStarted()
                    val samples = ShortArray(PIECE)
                    var cutBy: Exception? = null
                    while (!stop.isCompleted && cutBy == null) {
                        currentCoroutineContext().ensureActive()
                        try {
                            val count = capture.read(samples)
                            wav.write(samples, count)
                            onHeard(samples, count)
                        } catch (error: Exception) {
                            // Another app took the microphone, or the disk is full.
                            cutBy = error
                        }
                    }
                    wav.samples to cutBy
                }
            }
        }
    }

    /** To cancel the coroutine does not interrupt a [Capture.read] that never returns, so the microphone would stay open. */
    private suspend fun <T> stoppedByCancel(capture: Capture, record: suspend () -> T): T = coroutineScope {
        val stopper = launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                capture.stop()
            }
        }
        // Not left for later: this scope waits for it, so it comes before the capture closes.
        record().also { stopper.cancel() }
    }

    /** Deletes the recordings of an app that ended in the middle of a Ditado. For when none is in progress. */
    fun deleteLeftBehind() {
        folder.listFiles()?.forEach(File::delete)
    }

    private companion object {
        /** A twentieth of a second: how late the recording can notice that it has to stop. */
        const val PIECE = SAMPLE_RATE / 20
    }
}
