package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.Fab.Reason.KEYBOARD_CLOSED
import io.github.marciorf.openmic.field.Fab.Reason.SECRET_FIELD
import io.github.marciorf.openmic.widget.Notice
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetState
import io.github.marciorf.openmic.widget.WidgetState.Done
import io.github.marciorf.openmic.widget.WidgetState.Ending
import io.github.marciorf.openmic.widget.WidgetState.Processing
import io.github.marciorf.openmic.widget.WidgetState.Recording
import io.github.marciorf.openmic.widget.WidgetState.Told
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** With a recorder, a core, a field and a clock in memory. */
@OptIn(ExperimentalCoroutinesApi::class)
class DictationTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val platform = FakePlatform()
    private val recorder by lazy { FakeRecorder(temporary.root) }
    private val logged = mutableListOf<String>()

    /** What the core answers. */
    private var answer: suspend () -> DictationResult = { DictationResult.Text(SAID) }
    private var timesAsked = 0

    // The course of a Ditado.

    @Test
    fun `one touch records, another concludes, and the text goes in the field`() = test { dictation ->
        val answered = CompletableDeferred<DictationResult>()
        answer = { answered.await() }
        assertEquals(WidgetState.Fab, dictation.state)

        dictation.onTouch()
        assertEquals(Recording, dictation.state)
        assertEquals(1, recorder.files.size)

        dictation.onTouch()
        assertEquals(Processing(canCancel = true), dictation.state)
        assertEquals(emptyList<String>(), platform.events)

        answered.complete(DictationResult.Text(SAID))
        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(Done, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)

        advanceTimeBy(799)
        assertEquals(Done, dictation.state)
        advanceTimeBy(2)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `the check of the Widget concludes a recording, and does nothing in any other state`() = test { dictation ->
        answer = { awaitCancellation() }
        dictation.onFinish()
        assertEquals(WidgetState.Fab, dictation.state)

        dictation.onTouch()
        dictation.onFinish()
        assertEquals(Processing(canCancel = true), dictation.state)
        dictation.onFinish()
        assertEquals(Processing(canCancel = true), dictation.state)
        assertEquals(1, timesAsked)
    }

    @Test
    fun `without a saved key nothing is recorded, and the settings open on the key`() = test { dictation ->
        platform.hasKey = { false }

        dictation.onTouch()

        assertEquals(listOf("open key settings"), platform.events)
        assertEquals(0, recorder.timesAsked)
        assertEquals(WidgetState.Fab, dictation.state)
        // The next one asks again.
        platform.hasKey = { true }
        dictation.dictate()
        assertEquals("insert $SAID", platform.events.last())
    }

    @Test
    fun `without the permission of the microphone nothing is recorded, and the app asks for it`() = test { dictation ->
        platform.mayRecord = false

        dictation.onTouch()

        assertEquals(listOf("ask for microphone"), platform.events)
        assertEquals(0, recorder.timesAsked)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `an activation before the recording starts, or during the processing, is ignored`() = test { dictation ->
        val key = CompletableDeferred<Boolean>()
        val answered = CompletableDeferred<DictationResult>()
        val inserted = CompletableDeferred<Boolean>()
        var timesRead = 0
        platform.hasKey = { timesRead++; key.await() }
        platform.insert = { inserted.await() }
        answer = { answered.await() }

        repeat(2) { dictation.onTouch() }
        assertEquals(1, timesRead)
        key.complete(true)
        assertEquals(Recording, dictation.state)

        dictation.onTouch()
        dictation.onTouch()
        assertEquals(Processing(canCancel = true), dictation.state)
        answered.complete(DictationResult.Text(SAID))
        dictation.onTouch()
        assertEquals(Processing(canCancel = false), dictation.state)
        inserted.complete(true)

        assertEquals(Done, dictation.state)
        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(1, recorder.timesAsked)
        assertEquals(1, timesAsked)
    }

    // Cancelling.

    @Test
    fun `a Ditado cancelled while it records leaves no audio and asks nothing of the core`() = test { dictation ->
        dictation.onTouch()

        dictation.onCancel()

        assertEquals(WidgetState.Fab, dictation.state)
        runCurrent()
        assertEquals(emptyList<String>(), recorder.files)
        advanceTimeBy(600_000)
        assertEquals(0, timesAsked)
        assertEquals(emptyList<String>(), platform.events)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `a Ditado cancelled while the text is made leaves no audio and inserts nothing`() = test { dictation ->
        var cancelled = false
        answer = {
            try {
                awaitCancellation()
            } finally {
                cancelled = true
            }
        }
        dictation.onTouch()
        dictation.onFinish()

        dictation.onCancel()

        assertEquals(WidgetState.Fab, dictation.state)
        runCurrent()
        assertTrue(cancelled)
        assertEquals(emptyList<String>(), recorder.files)
        assertEquals(emptyList<String>(), platform.events)
    }

    @Test
    fun `an audio that is only ready after the cancellation is deleted`() = test { dictation ->
        val ended = CompletableDeferred<Unit>()
        recorder.ending = { withContext(NonCancellable) { ended.await() } }
        dictation.onTouch()
        dictation.onFinish()

        dictation.onCancel()
        assertEquals(WidgetState.Fab, dictation.state)
        ended.complete(Unit)
        runCurrent()

        assertEquals(emptyList<String>(), recorder.files)
        assertEquals(0, timesAsked)
    }

    @Test
    fun `once the text is on its way to the field, nothing cancels it`() = test { dictation ->
        val inserted = CompletableDeferred<Boolean>()
        platform.insert = { inserted.await() }
        dictation.onTouch()
        dictation.onFinish()
        assertEquals(Processing(canCancel = false), dictation.state)

        dictation.onCancel()
        assertEquals(Processing(canCancel = false), dictation.state)
        inserted.complete(true)

        assertEquals(Done, dictation.state)
    }

    // The limits of the recording.

    @Test
    fun `the last 30 seconds of the 5 minutes are counted down, and then the Ditado is processed`() = test { dictation ->
        answer = { awaitCancellation() }
        dictation.onTouch()

        advanceTimeBy(269_999)
        assertEquals(Recording, dictation.state)
        for ((wait, secondsLeft) in listOf(2L to 30, 1_000L to 29, 19_000L to 10, 9_000L to 1, 998L to 1)) {
            advanceTimeBy(wait)
            assertEquals(Ending(secondsLeft), dictation.state)
        }
        assertEquals(0, timesAsked)

        advanceTimeBy(2)
        assertEquals(Processing(canCancel = true), dictation.state)
        assertEquals(1, timesAsked)
    }

    @Test
    fun `the last seconds can be concluded and cancelled`() = test { dictation ->
        dictation.onTouch()
        advanceTimeBy(280_000)
        dictation.onCancel()
        assertEquals(WidgetState.Fab, dictation.state)

        dictation.onTouch()
        advanceTimeBy(280_000)
        dictation.onTouch()
        assertEquals(Done, dictation.state)
    }

    @Test
    fun `each recording has its own 5 minutes, from when the microphone opens`() = test { dictation ->
        dictation.onTouch()
        advanceTimeBy(200_000)
        dictation.onCancel()
        recorder.opening = { delay(5_000) }

        dictation.onTouch()
        advanceTimeBy(274_999)
        assertEquals(Recording, dictation.state)
        advanceTimeBy(2)
        assertEquals(Ending(30), dictation.state)
    }

    @Test
    fun `a recording too short or too quiet never gets to the core, and a notice says so and goes away`() = test { dictation ->
        for ((durationMs, loudnessDb, isHeard) in listOf(
            Triple(499L, VOICE, false),
            Triple(500L, VOICE, true),
            Triple(0L, -200, false),
            // The noise of a quiet room.
            Triple(4_200L, -60, false),
            Triple(4_200L, -56, false),
            Triple(4_200L, -55, true),
            // Someone who speaks low.
            Triple(4_200L, -45, true),
            Triple(300_000L, -60, false),
        )) {
            val case = "$durationMs ms, $loudnessDb dB"
            timesAsked = 0
            platform.events.clear()
            recorder.durationMs = durationMs
            recorder.loudnessDb = loudnessDb

            dictation.onTouch()
            dictation.onTouch()

            assertEquals(case, if (isHeard) 1 else 0, timesAsked)
            assertEquals(case, if (isHeard) listOf("insert $SAID") else emptyList(), platform.events)
            assertEquals(case, if (isHeard) Done else NOTHING_HEARD, dictation.state)
            assertEquals(case, emptyList<String>(), recorder.files)
            advanceTimeBy(3_999)
            assertEquals(case, if (isHeard) WidgetState.Fab else NOTHING_HEARD, dictation.state)
            advanceTimeBy(2)
            assertEquals(case, WidgetState.Fab, dictation.state)
        }
    }

    @Test
    fun `a new Ditado does not wait for how the last one ended, nor loses its place to it`() = test { dictation ->
        dictation.onTouch()
        dictation.onTouch()
        assertEquals(Done, dictation.state)

        dictation.onTouch()
        advanceTimeBy(5_000)
        assertEquals(Recording, dictation.state)

        recorder.durationMs = 0
        dictation.onTouch()
        assertEquals(NOTHING_HEARD, dictation.state)
        dictation.onTouch()
        advanceTimeBy(5_000)
        assertEquals(Recording, dictation.state)
    }

    // What fails.

    @Test
    fun `what the core answers without a text is told to the user`() = test { dictation ->
        for ((result, expected) in listOf(
            DictationResult.NoConnection to "tell NO_CONNECTION",
            DictationResult.RateLimited(120.0) to "tell RATE_LIMITED",
            DictationResult.KeyRefused to "tell KEY_REFUSED",
            // It was there when the Ditado started.
            DictationResult.KeyMissing to "open key settings",
            DictationResult.Unavailable(503) to "tell UNAVAILABLE",
        )) {
            platform.events.clear()
            answer = { result }
            dictation.dictate()
            assertEquals("$result", listOf(expected), platform.events)
            assertEquals("$result", WidgetState.Fab, dictation.state)
            assertEquals("$result", emptyList<String>(), recorder.files)
        }
    }

    @Test
    fun `a text with no words is nothing heard`() = test { dictation ->
        answer = { DictationResult.Text("") }

        dictation.dictate()

        assertEquals(NOTHING_HEARD, dictation.state)
        assertEquals(emptyList<String>(), platform.events)
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `a failure of any step is told, leaves no audio, and the next Ditado works`() = test { dictation ->
        fun fails(): Nothing = throw IOException(SAID)
        for ((expected, breaks) in listOf<Pair<String, () -> Unit>>(
            "tell MICROPHONE" to { recorder.opening = { throw MicrophoneException(IOException(SAID)) } },
            "tell RECORDING_FAILED" to { recorder.recording = { fails() } },
            "tell RECORDING_FAILED" to { recorder.ending = { fails() } },
            "tell UNAVAILABLE" to { answer = { fails() } },
            "open key settings" to { platform.hasKey = { fails() } },
            "insert $SAID, tell NOT_INSERTED" to { platform.insert = { fails() } },
            "insert $SAID, tell NOT_INSERTED" to { platform.insert = { false } },
        )) {
            platform.events.clear()
            breaks()
            dictation.dictate()
            assertEquals(expected, platform.events.joinToString())
            assertEquals(expected, WidgetState.Fab, dictation.state)
            assertEquals(expected, emptyList<String>(), recorder.files)

            allWorks()
            dictation.dictate()
            assertEquals("insert $SAID", platform.events.last())
            assertEquals(expected, Done, dictation.state)
            advanceTimeBy(1_000)
        }
    }

    @Test
    fun `a step that never ends does not hold the Ditado for ever`() = test { dictation ->
        // As a call to Android that nothing interrupts.
        val stuck: suspend () -> Unit = { withContext(NonCancellable) { CompletableDeferred<Unit>().await() } }
        for ((step, limitMs, expected) in listOf<Triple<() -> Unit, Long, String>>(
            Triple({ recorder.opening = stuck }, 10_000, "tell MICROPHONE"),
            Triple({ recorder.ending = stuck }, 20_000, "tell RECORDING_FAILED"),
            Triple({ answer = { awaitCancellation() } }, 80_000, "tell UNAVAILABLE"),
        )) {
            platform.events.clear()
            step()
            dictation.onTouch()
            if (expected != "tell MICROPHONE") dictation.onTouch()

            advanceTimeBy(limitMs - 1)
            assertEquals(expected, emptyList<String>(), platform.events)
            assertTrue(expected, dictation.state != WidgetState.Fab)
            advanceTimeBy(2)
            assertEquals(listOf(expected), platform.events)
            assertEquals(expected, WidgetState.Fab, dictation.state)

            allWorks()
            dictation.dictate()
            assertEquals(expected, "insert $SAID", platform.events.last())
            advanceTimeBy(1_000)
        }
    }

    // The keyboard.

    @Test
    fun `at rest the Widget is where the FAB is, and hides with it`() = test { dictation ->
        assertEquals(Widget.Shown(PLACE, WidgetState.Fab), dictation.widget.value)
        dictation.onFab(HIGHER)
        assertEquals(Widget.Shown(HIGHER, WidgetState.Fab), dictation.widget.value)
        dictation.onFab(CLOSED)
        assertEquals(Widget.Hidden(KEYBOARD_CLOSED), dictation.widget.value)
    }

    @Test
    fun `if the keyboard closes during a Ditado, the Widget stays until the end`() = test { dictation ->
        val answered = CompletableDeferred<DictationResult>()
        answer = { answered.await() }
        dictation.onTouch()

        // It slides away before it is closed.
        dictation.onFab(Fab.Shown(PLACE.x, y = 2150))
        dictation.onFab(CLOSED)
        assertEquals(Widget.Shown(PLACE, Recording), dictation.widget.value)
        dictation.onFinish()
        assertEquals(Widget.Shown(PLACE, Processing(canCancel = true)), dictation.widget.value)
        answered.complete(DictationResult.Text(SAID))
        assertEquals(Widget.Shown(PLACE, Done), dictation.widget.value)

        advanceTimeBy(801)
        assertEquals(Widget.Hidden(KEYBOARD_CLOSED), dictation.widget.value)
    }

    @Test
    fun `a keyboard that changes its height during a Ditado takes the Widget with it`() = test { dictation ->
        dictation.onTouch()

        dictation.onFab(HIGHER)
        dictation.onFab(CLOSED)

        assertEquals(Widget.Shown(HIGHER, Recording), dictation.widget.value)
    }

    @Test
    fun `where the FAB would not show, no Ditado starts from what is left of the last one`() = test { dictation ->
        for (hidden in listOf(CLOSED, Fab.Hidden(SECRET_FIELD))) {
            dictation.onFab(PLACE)
            dictation.dictate()
            dictation.onFab(hidden)
            val asked = recorder.timesAsked

            dictation.onTouch()

            assertEquals(Widget.Shown(PLACE, Done), dictation.widget.value)
            assertEquals(asked, recorder.timesAsked)
            advanceTimeBy(801)
        }
    }

    // The sounds and the wave.

    @Test
    fun `the recording starts and ends with a sound`() = test { dictation ->
        val opened = CompletableDeferred<Unit>()
        recorder.opening = { opened.await() }
        dictation.onTouch()
        assertEquals(emptyList<Sound>(), platform.sounds)

        opened.complete(Unit)
        assertEquals(listOf(Sound.RECORDING_STARTED), platform.sounds)
        dictation.onFinish()
        assertEquals(listOf(Sound.RECORDING_STARTED, Sound.RECORDING_FINISHED), platform.sounds)
        // The microphone may hear the first one.
        assertEquals(true, recorder.hadSound)
    }

    @Test
    fun `a microphone that opens after the end of the recording makes no sound of the start`() = test { dictation ->
        val opened = CompletableDeferred<Unit>()
        recorder.opening = { opened.await() }
        dictation.onTouch()

        dictation.onTouch()
        opened.complete(Unit)

        assertEquals(listOf(Sound.RECORDING_FINISHED), platform.sounds)
    }

    @Test
    fun `without the sounds a Ditado is silent, and the end of one that was cancelled always is`() = test { dictation ->
        platform.hasSounds = false
        dictation.dictate()
        assertEquals(emptyList<Sound>(), platform.sounds)
        assertEquals(false, recorder.hadSound)

        platform.hasSounds = true
        dictation.onTouch()
        dictation.onCancel()
        advanceTimeBy(1_000)
        assertEquals(listOf(Sound.RECORDING_STARTED), platform.sounds)
    }

    @Test
    fun `the wave has the last levels, from the newest on, and each recording begins with none`() = test { dictation ->
        dictation.onTouch()
        assertEquals(listOf(0f, 0f, 0f), dictation.wave.value)
        for (level in listOf(0.1f, 0.2f, 0.3f, 0.4f)) recorder.hear(level)
        assertEquals(listOf(0.4f, 0.3f, 0.2f), dictation.wave.value)
        dictation.onCancel()

        dictation.onTouch()
        assertEquals(listOf(0f, 0f, 0f), dictation.wave.value)
    }

    /** What fails can quote it, as the error of a JSON document does. */
    @Test
    fun `no line of the log has what was said, whatever happens`() = test { dictation ->
        fun fails(): Nothing = throw IOException("Unexpected JSON: $SAID", IllegalStateException(SAID))
        answer = { DictationResult.Text(SAID, historyId = 7) }
        dictation.dictate()
        for (breaks in listOf<() -> Unit>(
            { platform.insert = { false } },
            { platform.insert = { fails() } },
            { answer = { fails() } },
            { recorder.recording = { fails() } },
            { recorder.opening = { throw MicrophoneException(IOException(SAID)) } },
            { platform.hasKey = { fails() } },
        )) {
            allWorks()
            breaks()
            dictation.dictate()
        }

        // Each of the five failures has a line, and it says what failed.
        assertEquals("$logged", 5, logged.count { "IOException" in it })
        for (line in logged) for (word in SAID.split(" ")) assertFalse(line, word in line)
    }

    private val Dictation.state: WidgetState? get() = (widget.value as? Widget.Shown)?.state

    /** From the touch to the end, unless it ends before. */
    private fun Dictation.dictate() {
        onTouch()
        onFinish()
    }

    private fun allWorks() {
        platform.hasKey = { true }
        platform.insert = { true }
        recorder.opening = {}
        recorder.recording = {}
        recorder.ending = {}
        answer = { DictationResult.Text(SAID) }
    }

    /** With the keyboard open over a field. */
    private fun test(block: suspend TestScope.(Dictation) -> Unit) = runTest {
        val scope = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler))
        val speechToText = SpeechToText {
            timesAsked++
            answer()
        }
        val dictation = Dictation(scope, platform, recorder, speechToText, testScheduler.timeSource) { logged += it }
        dictation.onFab(PLACE)
        block(dictation)
        scope.cancel()
    }

    private class FakePlatform : DictationPlatform {
        val events = mutableListOf<String>()
        val sounds = mutableListOf<Sound>()
        var hasKey: suspend () -> Boolean = { true }
        var mayRecord = true
        var insert: suspend () -> Boolean = { true }
        override var hasSounds = true

        override suspend fun hasKey() = hasKey.invoke()

        override fun openKeySettings() {
            events += "open key settings"
        }

        override fun mayRecord() = mayRecord

        override fun askForMicrophone() {
            events += "ask for microphone"
        }

        override fun play(sound: Sound) {
            sounds += sound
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

        /** In dBFS. */
        const val VOICE = -30

        val NOTHING_HEARD = Told(Notice.NOTHING_HEARD)
        val PLACE = Fab.Shown(x = 890, y = 1310)
        val HIGHER = Fab.Shown(x = 890, y = 900)
        val CLOSED = Fab.Hidden(KEYBOARD_CLOSED)
    }
}
