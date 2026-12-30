package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.dictation.DictationState.IDLE
import io.github.marciorf.openmic.dictation.DictationState.PROCESSING
import io.github.marciorf.openmic.dictation.DictationState.RECORDING
import io.github.marciorf.openmic.dictation.DictationState.STARTING
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentLinkedQueue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** With the real recorder, and a microphone, a core and a field in memory. */
class DictationTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val folder get() = File(temporary.root, "audio")
    private val files get() = folder.list().orEmpty().toList()
    private val platform = FakePlatform()
    private val logged = ConcurrentLinkedQueue<String>()

    @Test
    fun `one touch records, another concludes, and the text goes in the field`() = test {
        val microphone = FakeMicrophone(ShortArray(16_000) { 1_000 })
        val processing = CompletableDeferred<Audio>()
        val answer = CompletableDeferred<DictationResult>()
        val dictation = dictation(microphone) { processing.complete(it); answer.await() }

        dictation.onFabClick()
        dictation.comesTo(RECORDING)
        microphone.allHeard.await()
        assertEquals(1, files.size)
        dictation.onFabClick()

        val audio = processing.await()
        assertEquals(PROCESSING, dictation.state.value)
        assertEquals(files.single(), audio.reference)
        assertTrue("${audio.durationMs}", audio.durationMs >= 1_000)
        assertFalse(microphone.isOpen)
        assertEquals(emptyList<String>(), platform.events)

        answer.complete(DictationResult.Text(SAID))
        dictation.comesTo(IDLE)
        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(emptyList<String>(), files)
    }

    @Test
    fun `without a saved key nothing is recorded, and the settings open on the key`() = test {
        platform.hasKey = { false }
        val microphone = FakeMicrophone()
        val dictation = dictation(microphone) { DictationResult.Text(SAID) }

        dictation.touchAndEnd()

        assertEquals(listOf("open key settings"), platform.events)
        assertEquals(0, microphone.timesOpened)
        // The next one asks again.
        platform.hasKey = { true }
        dictation.dictate()
        assertEquals("insert $SAID", platform.events.last())
    }

    @Test
    fun `without the permission of the microphone nothing is recorded, and the app asks for it`() = test {
        platform.mayRecord = false
        val microphone = FakeMicrophone()

        dictation(microphone) { DictationResult.Text(SAID) }.touchAndEnd()

        assertEquals(listOf("ask for microphone"), platform.events)
        assertEquals(0, microphone.timesOpened)
    }

    @Test
    fun `a touch before the recording starts and one while the text is made do nothing`() = test {
        val key = CompletableDeferred<Boolean>()
        platform.hasKey = { key.await() }
        val processing = CompletableDeferred<Unit>()
        val answer = CompletableDeferred<DictationResult>()
        val microphone = FakeMicrophone()
        val dictation = dictation(microphone) { processing.complete(Unit); answer.await() }

        dictation.onFabClick()
        assertEquals(STARTING, dictation.state.value)
        dictation.onFabClick()
        key.complete(true)
        dictation.comesTo(RECORDING)
        microphone.allHeard.await()
        assertEquals(RECORDING, dictation.state.value)

        dictation.onFabClick()
        processing.await()
        dictation.onFabClick()
        assertEquals(PROCESSING, dictation.state.value)
        answer.complete(DictationResult.Text(SAID))
        dictation.comesTo(IDLE)

        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(1, microphone.timesOpened)
    }

    @Test
    fun `what the core answers without a text is told to the user`() = test {
        val answers = mapOf(
            DictationResult.Text("") to "tell NOTHING_HEARD",
            DictationResult.NoConnection to "tell NO_CONNECTION",
            DictationResult.RateLimited(120.0) to "tell RATE_LIMITED",
            DictationResult.KeyRefused to "tell KEY_REFUSED",
            // It was there when the Ditado started.
            DictationResult.KeyMissing to "open key settings",
            DictationResult.Unavailable(503) to "tell UNAVAILABLE",
        )
        for ((answer, expected) in answers) {
            platform.events.clear()
            dictation { answer }.dictate()
            assertEquals("$answer", listOf(expected), platform.events)
            assertEquals("$answer", emptyList<String>(), files)
        }
    }

    @Test
    fun `a failure of any step is told, leaves no audio, and the next Ditado works`() = test {
        fun fails(): Nothing = throw IOException(SAID)
        val failures = mapOf<String, () -> Dictation>(
            "tell MICROPHONE" to { dictation(Microphone { fails() }) { DictationResult.Text(SAID) } },
            "tell RECORDING_FAILED" to { dictation(FakeMicrophone(breaksWith = IOException(SAID))) { DictationResult.Text(SAID) } },
            "tell UNAVAILABLE" to { dictation { fails() } },
            "open key settings" to { platform.hasKey = { fails() }; dictation { DictationResult.Text(SAID) } },
            "insert $SAID, tell NOT_INSERTED" to { platform.insert = { fails() }; dictation { DictationResult.Text(SAID) } },
        )
        for ((expected, failing) in failures) {
            val dictation = failing()
            platform.events.clear()
            dictation.onFabClick()
            dictation.state.first { it == RECORDING || it == IDLE }
            dictation.onFabClickIfRecording()
            dictation.comesTo(IDLE)
            assertEquals(listOf(expected), listOf(platform.events.joinToString()))
            assertEquals(expected, emptyList<String>(), files)

            platform.hasKey = { true }
            platform.insert = { true }
            dictation { DictationResult.Text(SAID) }.dictate()
            assertEquals("insert $SAID", platform.events.last())
        }
    }

    @Test
    fun `a text that did not go in is told`() = test {
        platform.insert = { false }

        dictation { DictationResult.Text(SAID) }.dictate()

        assertEquals(listOf("insert $SAID", "tell NOT_INSERTED"), platform.events)
    }

    @Test
    fun `a Ditado cancelled while it records leaves no audio and asks nothing of the core`() = test {
        val microphone = FakeMicrophone()
        var asked = false
        val dictation = dictation(microphone) { asked = true; DictationResult.Text(SAID) }
        dictation.onFabClick()
        dictation.comesTo(RECORDING)

        dictation.cancel()
        dictation.comesTo(IDLE)

        assertFalse(asked)
        assertFalse(microphone.isOpen)
        assertEquals(emptyList<String>(), files)
        assertEquals(emptyList<String>(), platform.events)
    }

    @Test
    fun `a Ditado cancelled while the text is made leaves no audio and inserts nothing`() = test {
        val processing = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Throwable>()
        val dictation = dictation {
            processing.complete(Unit)
            try {
                CompletableDeferred<DictationResult>().await()
            } catch (error: Throwable) {
                cancelled.complete(error)
                throw error
            }
        }
        dictation.onFabClick()
        dictation.comesTo(RECORDING)
        dictation.onFabClick()
        processing.await()

        dictation.cancel()
        dictation.comesTo(IDLE)

        assertTrue(cancelled.isCompleted)
        assertEquals(emptyList<String>(), files)
        assertEquals(emptyList<String>(), platform.events)
    }

    /** What fails can quote it, as the error of a JSON document does. */
    @Test
    fun `no line of the log has what was said, whatever happens`() = test {
        fun fails(): Nothing = throw IOException("Unexpected JSON: $SAID", IllegalStateException(SAID))
        dictation { DictationResult.Text(SAID, historyId = 7) }.dictate()
        platform.insert = { false }
        dictation { DictationResult.Text(SAID) }.dictate()
        platform.insert = { fails() }
        dictation { DictationResult.Text(SAID) }.dictate()
        dictation { fails() }.dictate()
        dictation(FakeMicrophone(breaksWith = IOException(SAID))) { fails() }.touchAndEnd()
        dictation(Microphone { fails() }) { fails() }.touchAndEnd()
        platform.hasKey = { fails() }
        dictation { fails() }.touchAndEnd()

        // Each of the five failures has a line, and it says what failed.
        assertEquals("$logged", 5, logged.count { "IOException" in it })
        for (line in logged) for (word in SAID.split(" ")) assertFalse(line, word in line)
    }

    private fun CoroutineScope.dictation(microphone: Microphone = FakeMicrophone(), speechToText: SpeechToText) =
        Dictation(this, platform, Recorder(folder, microphone), speechToText, logged::add)

    private suspend fun Dictation.comesTo(expected: DictationState) = state.first { it == expected }

    private fun Dictation.onFabClickIfRecording() {
        if (state.value == RECORDING) onFabClick()
    }

    private suspend fun Dictation.touchAndEnd() {
        onFabClick()
        comesTo(IDLE)
    }

    private suspend fun Dictation.dictate() {
        onFabClick()
        comesTo(RECORDING)
        onFabClick()
        comesTo(IDLE)
    }

    private fun test(block: suspend CoroutineScope.() -> Unit) = runBlocking {
        withTimeout(10_000) { supervisorScope { block() } }
    }

    private class FakePlatform : DictationPlatform {
        val events = mutableListOf<String>()
        var hasKey: suspend () -> Boolean = { true }
        var mayRecord = true
        var insert: suspend () -> Boolean = { true }

        override suspend fun hasKey() = hasKey.invoke()

        override fun openKeySettings() {
            events += "open key settings"
        }

        override fun mayRecord() = mayRecord

        override fun askForMicrophone() {
            events += "ask for microphone"
        }

        override suspend fun insert(text: String): Boolean {
            events += "insert $text"
            return insert.invoke()
        }

        override fun tell(problem: DictationProblem) {
            events += "tell $problem"
        }
    }

    private companion object {
        const val SAID = "Quinta combinamos girassol"
    }
}
