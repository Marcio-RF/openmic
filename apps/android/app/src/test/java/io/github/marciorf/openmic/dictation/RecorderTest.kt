package io.github.marciorf.openmic.dictation

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import kotlin.math.roundToInt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class RecorderTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val folder get() = File(temporary.root, "audio")
    private val files get() = folder.list().orEmpty().toList()

    @Test
    fun `what the microphone heard is a WAV of 16 kHz, mono, 16 bits`() = test {
        val heard = ShortArray(8_000) { (it * 7 - 28_000).toShort() }
        val microphone = FakeMicrophone(heard)

        val audio = Recorder(folder, microphone).record(microphone.allHeard)

        val wav = ByteBuffer.wrap(File(folder, audio.reference).readBytes()).order(ByteOrder.LITTLE_ENDIAN)
        fun text() = ByteArray(4).also(wav::get).decodeToString()
        assertEquals("RIFF", text())
        assertEquals(36 + 16_000, wav.int)
        assertEquals("WAVE", text())
        assertEquals("fmt ", text())
        // The length of this part, PCM, and one channel.
        assertEquals(listOf(16, 1, 1), listOf(wav.int, wav.short.toInt(), wav.short.toInt()))
        // Samples and bytes in a second, and bytes and bits in a sample.
        assertEquals(listOf(16_000, 32_000, 2, 16), listOf(wav.int, wav.int, wav.short.toInt(), wav.short.toInt()))
        assertEquals("data", text())
        assertEquals(16_000, wav.int)
        assertArrayEquals(heard, ShortArray(8_000).also { wav.asShortBuffer().get(it) })
        assertEquals(44 + 16_000, wav.capacity())
        assertEquals(500, audio.durationMs)
    }

    @Test
    fun `the microphone is open from the start to the end of the recording, and not after it`() = test {
        val microphone = FakeMicrophone()
        val stop = CompletableDeferred<Unit>()
        val started = CompletableDeferred<Boolean>()

        val recording = async { Recorder(folder, microphone).record(stop) { started.complete(microphone.isOpen) } }

        assertTrue(started.await())
        assertTrue(microphone.isOpen)
        stop.complete(Unit)
        recording.await()
        assertEquals(false, microphone.isOpen)
    }

    @Test
    fun `closing the audio deletes its file, and each recording has its own`() = test {
        val microphone = FakeMicrophone()
        val recorder = Recorder(folder, microphone)
        val first = recorder.record(microphone.allHeard)
        val second = recorder.record(microphone.allHeard)
        assertEquals(setOf(first.reference, second.reference), files.toSet())
        assertEquals(2, files.size)

        first.close()

        assertEquals(listOf(second.reference), files)
    }

    @Test
    fun `a cancelled recording leaves no file and closes the microphone`() = test {
        val microphone = FakeMicrophone()
        val started = CompletableDeferred<Unit>()
        val recording = async { Recorder(folder, microphone).record(CompletableDeferred<Unit>()) { started.complete(Unit) } }
        started.await()
        assertEquals(1, files.size)

        recording.cancelAndJoin()

        assertEquals(emptyList<String>(), files)
        assertEquals(false, microphone.isOpen)
    }

    /** Android can leave the read waiting for ever, and nothing else interrupts it. */
    @Test
    fun `a cancelled recording also ends when the microphone gives nothing more`() = test {
        val microphone = StuckMicrophone()
        val recording = async(start = CoroutineStart.UNDISPATCHED) { Recorder(folder, microphone).record(CompletableDeferred<Unit>()) }
        microphone.reading.await()

        recording.cancel()

        val hasEnded = withTimeoutOrNull(2_000) { recording.join() } != null
        // So that the test itself ends.
        microphone.stopped.countDown()
        assertTrue("it still records", hasEnded)
        assertTrue("the microphone is still open", microphone.isClosed)
        assertEquals(emptyList<String>(), files)
    }

    @Test
    fun `a microphone that does not open is told apart, and leaves no file`() = test {
        val recorder = Recorder(folder) { throw SecurityException("no permission") }
        var started = false

        val error = runCatching { recorder.record(CompletableDeferred<Unit>()) { started = true } }.exceptionOrNull()

        assertTrue("$error", error is MicrophoneException)
        assertEquals(false, started)
        assertEquals(emptyList<String>(), files)
    }

    @Test
    fun `a recording that breaks in the middle keeps what was heard, and says that it has no end`() = test {
        val heard = ShortArray(8_000) { 3_277 }
        val microphone = FakeMicrophone(heard, breaksWith = IOException("gone"))

        val audio = Recorder(folder, microphone).record(CompletableDeferred<Unit>())

        assertEquals("gone", audio.cutBy?.message)
        assertEquals(500, audio.durationMs)
        assertEquals(-20, audio.loudnessDb)
        val wav = ByteBuffer.wrap(File(folder, audio.reference).readBytes()).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("the length in the header", 16_000, wav.getInt(40))
        assertEquals(44 + 16_000, wav.capacity())
        assertEquals(false, microphone.isOpen)
    }

    @Test
    fun `a recording that got to its end was not cut`() = test {
        val microphone = FakeMicrophone()
        assertEquals(null, Recorder(folder, microphone).record(microphone.allHeard).cutBy)
    }

    @Test
    fun `what an app that ended left behind is deleted`() {
        folder.mkdirs()
        File(folder, "recording-3").writeText("audio")

        Recorder(folder, FakeMicrophone()).deleteLeftBehind()

        assertEquals(emptyList<String>(), files)
    }

    @Test
    fun `each twentieth of a second gives its level, and the audio says how loud the voice got`() = test {
        // Half a second of silence, and then one of a voice at -20 dBFS.
        val microphone = FakeMicrophone(ShortArray(8_000) + ShortArray(16_000) { 3_277 })
        val levels = ConcurrentLinkedQueue<Float>()

        val audio = Recorder(folder, microphone).record(microphone.allHeard, hasSound = false, {}, levels::add)

        assertEquals(List(10) { 0f }, levels.take(10))
        assertEquals(List(20) { 88 }, levels.drop(10).take(20).map { (it * 100).roundToInt() })
        assertEquals(-20, audio.loudnessDb)
    }

    @Test
    fun `a recording without even a short word in a normal voice is quiet`() = test {
        for ((voicePeriods, isQuiet) in listOf(0 to true, 2 to true, 3 to false, 60 to false)) {
            // At -20 dBFS, and then the silence of the last 8 periods.
            val microphone = FakeMicrophone(ShortArray(voicePeriods * 800) { 3_277 } + ShortArray(8 * 800))

            val audio = Recorder(folder, microphone).record(microphone.allHeard)

            assertEquals(voicePeriods, audio.voicePeriods)
            assertEquals("$voicePeriods", isQuiet, audio.isQuiet)
        }
    }

    /** Its read only returns after [Capture.stop]. */
    private class StuckMicrophone : Microphone {
        val reading = CompletableDeferred<Unit>()
        val stopped = CountDownLatch(1)

        @Volatile
        var isClosed = false

        override fun open() = object : Capture {
            override fun read(samples: ShortArray): Int {
                reading.complete(Unit)
                stopped.await()
                return 0
            }

            override fun stop() = stopped.countDown()

            override fun close() {
                isClosed = true
            }
        }
    }

    private suspend fun Recorder.record(stop: Job, onStarted: () -> Unit = {}) = record(stop, hasSound = false, onStarted) {}

    private fun test(block: suspend CoroutineScope.() -> Unit) = runBlocking { withTimeout(10_000) { block() } }
}
