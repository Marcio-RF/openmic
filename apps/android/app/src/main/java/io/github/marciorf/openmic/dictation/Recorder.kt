package io.github.marciorf.openmic.dictation

import java.io.File
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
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
}

/** The microphone did not open. */
class MicrophoneException(cause: Exception) : Exception(cause)

/** A finished recording: a WAV file, which closing deletes. */
class Audio(private val file: File, val durationMs: Long) : AutoCloseable {
    /** What the core calls it. The HTTP adapter finds the file by it. */
    val reference: String get() = file.name

    override fun close() {
        file.delete()
    }
}

/** Records the speech of a Ditado in a temporary file in [folder]: WAV, 16 kHz, mono. */
class Recorder(private val folder: File, private val microphone: Microphone) {
    private val lastId = AtomicLong()

    /**
     * Records until [stop] completes, and calls [onStarted] once the microphone
     * is open. Nothing of the recording is left if this throws or is cancelled.
     */
    suspend fun record(stop: Job, onStarted: () -> Unit): Audio {
        val file = File(folder, "recording-${lastId.incrementAndGet()}")
        try {
            val samples = withContext(Dispatchers.IO) { write(file, stop, onStarted) }
            return Audio(file, samples * 1000 / SAMPLE_RATE)
        } catch (error: Throwable) {
            // Also when it is cancelled after the last sample.
            file.delete()
            throw error
        }
    }

    /** Gives how many samples the file has. */
    private suspend fun write(file: File, stop: Job, onStarted: () -> Unit): Long {
        val capture = try {
            microphone.open()
        } catch (error: Exception) {
            throw MicrophoneException(error)
        }
        return capture.use {
            folder.mkdirs()
            WavFile(file).use { wav ->
                onStarted()
                val samples = ShortArray(PIECE)
                while (!stop.isCompleted) {
                    currentCoroutineContext().ensureActive()
                    wav.write(samples, capture.read(samples))
                }
                wav.samples
            }
        }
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
