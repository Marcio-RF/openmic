package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.wire
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.Fab.Reason.KEYBOARD_CLOSED
import io.github.marciorf.openmic.field.Fab.Reason.SECRET_FIELD
import io.github.marciorf.openmic.widget.Notice
import io.github.marciorf.openmic.widget.Problem
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetState
import io.github.marciorf.openmic.widget.WidgetState.Done
import io.github.marciorf.openmic.widget.WidgetState.Ending
import io.github.marciorf.openmic.widget.WidgetState.Failed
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

    /** The last audio that the core got. */
    private var audioAsked: String? = null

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
    fun `without the permission of the microphone nothing is recorded, and the error leads to it`() = test { dictation ->
        platform.mayRecord = false

        dictation.onTouch()

        assertEquals(0, recorder.timesAsked)
        assertEquals(Failed(Problem.Microphone), dictation.state)
        assertEquals(emptyList<String>(), platform.events)
        advanceTimeBy(600_000)
        assertEquals(Failed(Problem.Microphone), dictation.state)

        dictation.onAct()
        assertEquals(listOf("open microphone settings"), platform.events)
        assertEquals(WidgetState.Fab, dictation.state)
        // Unlike one with an audio, it does not wait for the user to come back.
        dictation.onFab(CLOSED)
        dictation.onFab(PLACE)
        assertEquals(WidgetState.Fab, dictation.state)

        dictation.onTouch()
        assertEquals(Failed(Problem.Microphone), dictation.state)
        platform.mayRecord = true
        dictation.onTouch()
        dictation.onCancel()
        assertEquals("another Ditado ends the error", WidgetState.Fab, dictation.state)
    }

    @Test
    fun `an activation before the recording starts, or during the processing, is ignored`() = test { dictation ->
        val key = CompletableDeferred<Boolean>()
        val answered = CompletableDeferred<DictationResult>()
        val inserted = CompletableDeferred<Boolean>()
        var timesRead = 0
        platform.hasKey = { timesRead++; key.await() }
        platform.field?.insert = { inserted.await() }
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

    /** Nobody could conclude nor cancel what has no Widget. */
    @Test
    fun `when the keyboard closes, or the field becomes secret, while the key is read, nothing is recorded`() = test { dictation ->
        for (hidden in listOf(CLOSED, Fab.Hidden(SECRET_FIELD))) {
            val key = CompletableDeferred<Boolean>()
            platform.hasKey = { key.await() }
            dictation.onTouch()
            dictation.onFab(hidden)

            key.complete(true)

            assertEquals("$hidden", 0, recorder.timesAsked)
            assertEquals(Widget.Hidden(hidden.reason), dictation.widget.value)
            dictation.onFab(PLACE)
            assertEquals("$hidden", WidgetState.Fab, dictation.state)
        }
        platform.hasKey = { true }
        dictation.dictate()
        assertEquals(listOf("insert $SAID"), platform.events)
    }

    @Test
    fun `the progress is that of the Ditado, also when no Widget shows it`() = test { dictation ->
        assertEquals(WidgetState.Fab, dictation.progress.value)
        dictation.failWith(DictationResult.NoConnection)
        assertEquals(Failed(Problem.NoConnection), dictation.progress.value)
        val key = CompletableDeferred<Boolean>()
        platform.hasKey = { key.await() }
        dictation.onTouch()
        dictation.onFab(CLOSED)
        key.complete(true)

        assertEquals(Widget.Hidden(KEYBOARD_CLOSED), dictation.widget.value)
        assertEquals(Failed(Problem.NoConnection), dictation.progress.value)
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
        platform.field?.insert = { inserted.await() }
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
    fun `the limits of a Ditado are those of Windows`() {
        val limits = mapOf(
            "longestRecordingMs" to LONGEST_RECORDING.inWholeMilliseconds,
            "countdownMs" to COUNTDOWN.inWholeMilliseconds,
            "shortestRecordingMs" to SHORTEST_RECORDING.inWholeMilliseconds,
            "silenceThresholdDb" to SILENCE_THRESHOLD_DB,
        )
        assertEquals(wire("dictation-limits.json"), JsonObject(limits.mapValues { JsonPrimitive(it.value) }))
    }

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
    fun `what the core answers without a text is an error that stays, with the audio`() = test { dictation ->
        for ((result, problem) in listOf(
            DictationResult.NoConnection to Problem.NoConnection,
            DictationResult.RateLimited(null) to Problem.RateLimited(minutes = null),
            DictationResult.KeyRefused to Problem.KeyRefused(),
            // It was there when the Ditado started.
            DictationResult.KeyMissing to Problem.KeyRefused(),
            DictationResult.Unavailable(503) to Problem.Unavailable,
        )) {
            answer = { result }
            dictation.dictate()
            assertEquals(Failed(problem), dictation.state)
            advanceTimeBy(600_000)
            assertEquals(Failed(problem), dictation.state)
            // Only the last one.
            assertEquals("$result", listOf("recording-${recorder.timesAsked}"), recorder.files)
            assertEquals("$result", emptyList<String>(), platform.events)
        }
    }

    @Test
    fun `trying again asks the core about the same audio, and the text goes in the same field`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        val origin = platform.field
        val answered = CompletableDeferred<DictationResult>()
        answer = { answered.await() }

        dictation.onAct()
        assertEquals(Processing(canCancel = true), dictation.state)
        assertEquals("recording-1", audioAsked)
        platform.field = FakeField()
        answered.complete(DictationResult.Text(SAID))

        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(1, origin?.timesUsed)
        assertEquals(Done, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
        assertEquals(1, recorder.timesAsked)
        advanceTimeBy(801)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `trying again can fail for another reason, and then again be tried`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)

        answer = { DictationResult.Unavailable(500) }
        dictation.onAct()
        assertEquals(Failed(Problem.Unavailable), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)

        answer = { DictationResult.Text(SAID) }
        dictation.onAct()
        assertEquals(Done, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `cancelling another try goes back to the error, with its audio`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        answer = { awaitCancellation() }
        dictation.onAct()

        dictation.onCancel()

        runCurrent()
        assertEquals(Failed(Problem.NoConnection), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)
    }

    @Test
    fun `an audio in which another try hears nothing is not kept`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        answer = { DictationResult.Text("") }

        dictation.onAct()

        assertEquals(NOTHING_HEARD, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
        advanceTimeBy(4_001)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `discarding the error deletes the audio`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)

        dictation.onDiscard()

        assertEquals(WidgetState.Fab, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
        assertEquals(1, timesAsked)
    }

    @Test
    fun `the buttons of the error do nothing in any other state`() = test { dictation ->
        fun touchBoth() {
            dictation.onAct()
            dictation.onDiscard()
        }
        touchBoth()
        assertEquals(WidgetState.Fab, dictation.state)
        dictation.failWith(DictationResult.NoConnection)
        dictation.onTouch()

        touchBoth()

        assertEquals(Recording, dictation.state)
        assertEquals(setOf("recording-1", "recording-2"), recorder.files.toSet())
        assertEquals(1, timesAsked)
    }

    @Test
    fun `another Ditado that is concluded deletes the audio of the error, and one that is not leaves it`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)

        dictation.onTouch()
        assertEquals(Recording, dictation.state)
        dictation.onCancel()
        runCurrent()
        assertEquals(Failed(Problem.NoConnection), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)

        recorder.loudnessDb = -60
        dictation.dictate()
        assertEquals(NOTHING_HEARD, dictation.state)
        advanceTimeBy(4_001)
        assertEquals(Failed(Problem.NoConnection), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)

        allWorks()
        dictation.dictate()
        assertEquals(Done, dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
        advanceTimeBy(801)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `an error without an audio does not take away the audio of the one before`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        recorder.opening = { throw MicrophoneException(IOException()) }

        dictation.onTouch()
        assertEquals(Failed(Problem.Microphone), dictation.state)
        dictation.onDiscard()

        assertEquals(Failed(Problem.NoConnection), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)
    }

    @Test
    fun `the time until Groq takes requests again is in minutes, rounded up, and goes down`() = test { dictation ->
        dictation.failWith(DictationResult.RateLimited(130.0))
        assertEquals(Failed(Problem.RateLimited(minutes = 3)), dictation.state)
        assertTrue("$logged", logged.last().endsWith("problem=RateLimited(minutes=3)"))

        for ((wait, minutes) in listOf(9_999L to 3, 2L to 2, 59_998L to 2, 2L to 1, 59_998L to 1, 2L to null)) {
            advanceTimeBy(wait)
            assertEquals(Failed(Problem.RateLimited(minutes)), dictation.state)
        }
        // The app never tries again by itself.
        advanceTimeBy(600_000)
        assertEquals(1, timesAsked)
        assertEquals(listOf("recording-1"), recorder.files)
    }

    @Test
    fun `a limit that is already over has no time`() = test { dictation ->
        dictation.failWith(DictationResult.RateLimited(0.0))

        assertEquals(Failed(Problem.RateLimited(minutes = null)), dictation.state)
    }

    @Test
    fun `the time of the limit also goes down while the error is not on the screen`() = test { dictation ->
        dictation.failWith(DictationResult.RateLimited(130.0))
        dictation.onTouch()
        advanceTimeBy(30_000)
        assertEquals(Recording, dictation.state)

        dictation.onCancel()

        assertEquals(Failed(Problem.RateLimited(minutes = 2)), dictation.state)
    }

    @Test
    fun `from a refused key to the settings and back, the audio waits, and can then be tried again`() = test { dictation ->
        dictation.failWith(DictationResult.KeyRefused)

        dictation.onAct()
        assertEquals(listOf("open key settings"), platform.events)
        assertEquals(1, timesAsked)
        // Not over the settings, which are still on their way.
        dictation.onFab(HIGHER)
        assertEquals(WidgetState.Fab, dictation.state)
        dictation.onFab(CLOSED)
        dictation.onFab(Fab.Hidden(SECRET_FIELD))
        assertEquals(Widget.Hidden(SECRET_FIELD), dictation.widget.value)

        dictation.onFab(PLACE)
        assertEquals(Widget.Shown(PLACE, Failed(Problem.KeyRefused(wasInSettings = true))), dictation.widget.value)
        assertEquals(listOf("recording-1"), recorder.files)

        answer = { DictationResult.KeyRefused }
        dictation.onAct()
        assertEquals("the key is still wrong", Failed(Problem.KeyRefused()), dictation.state)
        // The keyboard is already closed.
        dictation.onFab(CLOSED)
        dictation.onAct()
        dictation.onFab(PLACE)
        answer = { DictationResult.Text(SAID) }
        dictation.onAct()
        assertEquals("insert $SAID", platform.events.last())
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `when the text is not made and the key cannot be read, the error is about the key`() = test { dictation ->
        answer = { throw IOException() }
        for (broken in listOf<suspend () -> Boolean>({ false }, { throw IOException() })) {
            dictation.onTouch()
            platform.hasKey = broken
            dictation.onFinish()

            assertEquals(Failed(Problem.KeyRefused()), dictation.state)
            platform.hasKey = { true }
        }
    }

    @Test
    fun `when the Accessibility Service ends, the audio of the error goes with it`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        dictation.close()
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `when the Accessibility Service ends during another try, no audio stays`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        answer = { awaitCancellation() }
        dictation.onAct()

        dictation.close()

        runCurrent()
        assertEquals(emptyList<String>(), recorder.files)
    }

    // The field where the Ditado started, and the clipboard.

    @Test
    fun `the text goes to the field where the Ditado started, or to the clipboard`() = test { dictation ->
        val origin = checkNotNull(platform.field)
        dictation.onTouch()
        // The user went to another one, and the first does not take it.
        val other = FakeField()
        platform.field = other
        origin.insert = { false }

        dictation.onFinish()

        assertEquals(listOf("insert $SAID", "copy $SAID"), platform.events)
        assertEquals(1, origin.timesUsed)
        assertEquals(0, other.timesUsed)
        assertEquals(Told(Notice.COPIED), dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
        advanceTimeBy(4_001)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `without a field, or with one that breaks, the text goes to the clipboard`() = test { dictation ->
        platform.field = null
        dictation.dictate()
        assertEquals(listOf("copy $SAID"), platform.events)
        assertEquals(Told(Notice.COPIED), dictation.state)

        platform.events.clear()
        platform.field = FakeField().also { it.insert = { throw IOException() } }
        dictation.dictate()
        assertEquals(listOf("copy $SAID"), platform.events.drop(1))
        assertEquals(Told(Notice.COPIED), dictation.state)
    }

    @Test
    fun `another try that finds the user elsewhere leaves the text in the clipboard`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        platform.field?.insert = { false }
        answer = { DictationResult.Text(SAID) }

        dictation.onAct()

        assertEquals("copy $SAID", platform.events.last())
        assertEquals(Told(Notice.COPIED), dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `a text that goes neither to the field nor to the clipboard is an error, with the audio`() = test { dictation ->
        platform.field?.insert = { false }
        platform.copy = { throw SecurityException() }

        dictation.dictate()

        assertEquals(Failed(Problem.TextLost), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)
        platform.copy = {}
        dictation.onAct()
        assertEquals(Told(Notice.COPIED), dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
    }

    /** Making it again would add a second item to the Histórico, and could fail. */
    @Test
    fun `another try of a text that is already made only delivers it, as many times as it takes`() = test { dictation ->
        platform.field?.insert = { false }
        platform.copy = { throw SecurityException() }
        answer = { DictationResult.Text(SAID, listOf(DictationResult.Warning.INSERTED_WITHOUT_CLEANUP)) }
        dictation.dictate()
        answer = { DictationResult.NoConnection }

        dictation.onAct()
        assertEquals(Failed(Problem.TextLost), dictation.state)
        platform.field?.insert = { true }
        dictation.onAct()

        assertEquals(1, timesAsked)
        assertEquals(List(3) { "insert $SAID" }, platform.events)
        assertEquals(Told(Notice.INSERTED_WITHOUT_CLEANUP), dictation.state)
        assertEquals(emptyList<String>(), recorder.files)
    }

    @Test
    fun `the settings get to know of a key that Groq refused, and of no other failure`() = test { dictation ->
        for ((result, times) in listOf(
            DictationResult.NoConnection to 0,
            DictationResult.Unavailable(503) to 0,
            // The vault says it, and not Groq.
            DictationResult.KeyMissing to 0,
            DictationResult.KeyRefused to 1,
        )) {
            dictation.failWith(result)
            assertEquals("$result", times, platform.timesKeyRefused)
        }
    }

    @Test
    fun `a Ditado never starts in a password field, and a notice says so`() = test { dictation ->
        platform.field = FakeField(isSecret = true)
        dictation.onTouch()
        assertEquals(Told(Notice.PASSWORD_FIELD), dictation.state)
        advanceTimeBy(4_001)
        assertEquals(WidgetState.Fab, dictation.state)

        // From the circle of an error, which is there without the FAB.
        platform.field = FakeField()
        dictation.failWith(DictationResult.NoConnection)
        val asked = recorder.timesAsked
        dictation.onFab(Fab.Hidden(SECRET_FIELD))
        dictation.onTouch()
        assertEquals(Widget.Shown(PLACE, Told(Notice.PASSWORD_FIELD)), dictation.widget.value)
        advanceTimeBy(4_001)
        assertEquals(Failed(Problem.NoConnection), dictation.state)
        assertEquals(asked, recorder.timesAsked)
        assertEquals(1, recorder.files.size)
    }

    // What the user has to know about a text.

    @Test
    fun `what the text did not have is told in notices, one after the other, which go away`() = test { dictation ->
        val without = DictationResult.Warning.INSERTED_WITHOUT_CLEANUP
        val unavailable = DictationResult.Warning.CLEANUP_UNAVAILABLE
        for ((warnings, isCut, goesIn, expected) in listOf(
            Case(listOf(without), false, true, listOf(Notice.INSERTED_WITHOUT_CLEANUP)),
            // The second also says the first.
            Case(listOf(without, unavailable), false, true, listOf(Notice.CLEANUP_UNAVAILABLE)),
            Case(emptyList(), true, true, listOf(Notice.END_MISSING)),
            Case(listOf(without), true, true, listOf(Notice.END_MISSING, Notice.INSERTED_WITHOUT_CLEANUP)),
            Case(listOf(without), false, false, listOf(Notice.COPIED_WITHOUT_CLEANUP)),
            Case(listOf(without, unavailable), false, false, listOf(Notice.COPIED, Notice.CLEANUP_UNAVAILABLE)),
            Case(emptyList(), true, false, listOf(Notice.COPIED, Notice.END_MISSING)),
        )) {
            recorder.cutBy = if (isCut) IOException() else null
            platform.field?.insert = { goesIn }
            answer = { DictationResult.Text(SAID, warnings) }

            dictation.dictate()

            for (notice in expected) {
                assertEquals("$expected", Told(notice), dictation.state)
                advanceTimeBy(3_999)
                assertEquals("$expected", Told(notice), dictation.state)
                advanceTimeBy(2)
            }
            assertEquals("$expected", WidgetState.Fab, dictation.state)
        }
    }

    @Test
    fun `a recording that breaks goes on by itself with what was said until then`() = test { dictation ->
        recorder.cutBy = IOException()
        val answered = CompletableDeferred<DictationResult>()
        answer = { answered.await() }

        dictation.onTouch()

        assertEquals(Processing(canCancel = true), dictation.state)
        assertEquals(listOf(Sound.RECORDING_STARTED, Sound.RECORDING_FINISHED), platform.sounds)
        answered.complete(DictationResult.Text(SAID))
        assertEquals(listOf("insert $SAID"), platform.events)
        assertEquals(Told(Notice.END_MISSING), dictation.state)
    }

    @Test
    fun `a recording that breaks before anything was heard is an error, and there is nothing to try again`() = test { dictation ->
        recorder.cutBy = IOException()
        for ((durationMs, loudnessDb) in listOf(0L to -200, 2_000L to -60)) {
            recorder.durationMs = durationMs
            recorder.loudnessDb = loudnessDb

            dictation.onTouch()

            assertEquals(Failed(Problem.RecordingFailed), dictation.state)
            assertEquals(emptyList<String>(), recorder.files)
            assertEquals(0, timesAsked)
            dictation.onAct()
            assertEquals(Failed(Problem.RecordingFailed), dictation.state)
            dictation.onDiscard()
            assertEquals(WidgetState.Fab, dictation.state)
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
    fun `a failure of any step is told, and the next Ditado works`() = test { dictation ->
        fun fails(): Nothing = throw IOException(SAID)
        for ((expected, breaks) in listOf<Pair<Problem, () -> Unit>>(
            Problem.Microphone to { recorder.opening = { throw MicrophoneException(IOException(SAID)) } },
            Problem.RecordingFailed to { recorder.recording = { fails() } },
            Problem.RecordingFailed to { recorder.ending = { fails() } },
            Problem.Unavailable to { answer = { fails() } },
        )) {
            breaks()
            dictation.dictate()
            assertEquals(Failed(expected), dictation.state)
            assertEquals("$expected", if (expected == Problem.Unavailable) 1 else 0, recorder.files.size)

            allWorks()
            dictation.dictate()
            assertEquals("$expected", Done, dictation.state)
            assertEquals("$expected", emptyList<String>(), recorder.files)
            advanceTimeBy(1_000)
            assertEquals("$expected", WidgetState.Fab, dictation.state)
        }
    }

    @Test
    fun `a key that cannot be read when the Ditado starts opens the settings, which say it`() = test { dictation ->
        platform.hasKey = { throw IOException(SAID) }

        dictation.onTouch()

        assertEquals(listOf("open key settings"), platform.events)
        assertEquals(WidgetState.Fab, dictation.state)
    }

    @Test
    fun `a step that never ends does not hold the Ditado for ever`() = test { dictation ->
        // As a call to Android that nothing interrupts.
        val stuck: suspend () -> Unit = { withContext(NonCancellable) { CompletableDeferred<Unit>().await() } }
        for ((step, limitMs, expected) in listOf<Triple<() -> Unit, Long, Problem>>(
            Triple({ recorder.opening = stuck }, 10_000, Problem.Microphone),
            Triple({ recorder.ending = stuck }, 20_000, Problem.RecordingFailed),
            Triple({ answer = { awaitCancellation() } }, 80_000, Problem.Unavailable),
        )) {
            step()
            dictation.onTouch()
            if (expected != Problem.Microphone) dictation.onTouch()

            advanceTimeBy(limitMs - 1)
            assertTrue("$expected", dictation.state !is Failed)
            advanceTimeBy(2)
            assertEquals(Failed(expected), dictation.state)

            allWorks()
            dictation.dictate()
            assertEquals("$expected", Done, dictation.state)
            advanceTimeBy(1_000)
        }
    }

    /** Its text would otherwise enter the Histórico, and another try would add a second one. */
    @Test
    fun `the core is told of a Ditado that passed the time, and its audio is kept`() = test { dictation ->
        var cancelled = false
        answer = {
            try {
                awaitCancellation()
            } finally {
                cancelled = true
            }
        }
        dictation.dictate()

        advanceTimeBy(80_001)

        assertTrue(cancelled)
        assertEquals(Failed(Problem.Unavailable), dictation.state)
        assertEquals(listOf("recording-1"), recorder.files)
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
    fun `with the keyboard closed, no Ditado starts from what is left of the last one`() = test { dictation ->
        dictation.dictate()
        dictation.onFab(CLOSED)

        dictation.onTouch()

        assertEquals(Widget.Shown(PLACE, Done), dictation.widget.value)
        assertEquals(1, recorder.timesAsked)
    }

    @Test
    fun `an error stays on the screen after the keyboard closes, and so does another try`() = test { dictation ->
        dictation.failWith(DictationResult.NoConnection)
        dictation.onFab(CLOSED)
        assertEquals(Widget.Shown(PLACE, Failed(Problem.NoConnection)), dictation.widget.value)

        answer = { awaitCancellation() }
        dictation.onAct()
        assertEquals(Widget.Shown(PLACE, Processing(canCancel = true)), dictation.widget.value)
        dictation.onCancel()
        dictation.onDiscard()
        assertEquals(Widget.Hidden(KEYBOARD_CLOSED), dictation.widget.value)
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
            { platform.field?.insert = { false } },
            { platform.field?.insert = { fails() } },
            { platform.field?.insert = { false }; platform.copy = { fails() } },
            { recorder.cutBy = IOException(SAID) },
            { answer = { fails() } },
            { recorder.recording = { fails() } },
            { recorder.opening = { throw MicrophoneException(IOException(SAID)) } },
            { platform.hasKey = { fails() } },
        )) {
            allWorks()
            breaks()
            dictation.dictate()
        }

        // Each of the seven failures has a line, and it says what failed.
        assertEquals("$logged", 7, logged.count { "IOException" in it })
        for (line in logged) for (word in SAID.split(" ")) assertFalse(line, word in line)
    }

    private val Dictation.state: WidgetState? get() = (widget.value as? Widget.Shown)?.state

    /** From the touch to the end, unless it ends before. */
    private fun Dictation.dictate() {
        onTouch()
        onFinish()
    }

    private fun Dictation.failWith(result: DictationResult) {
        answer = { result }
        dictate()
    }

    private fun allWorks() {
        platform.hasKey = { true }
        platform.field?.insert = { true }
        platform.copy = {}
        recorder.cutBy = null
        recorder.loudnessDb = VOICE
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
            audioAsked = it.reference
            answer()
        }
        val dictation = Dictation(scope, platform, recorder, speechToText, testScheduler.timeSource) { logged += it }
        dictation.onFab(PLACE)
        block(dictation)
        scope.cancel()
    }

    /** What the core warns, whether the recording broke, whether the text goes in the field, and what is told. */
    private data class Case(
        val warnings: List<DictationResult.Warning>,
        val isCut: Boolean,
        val goesIn: Boolean,
        val expected: List<Notice>,
    )

    private inner class FakeField(private val isSecret: Boolean = false) : OriginField {
        var insert: suspend () -> Boolean = { true }
        var timesUsed = 0
            private set

        override fun isSecret() = isSecret

        override suspend fun insert(text: String): Boolean {
            timesUsed++
            platform.events += "insert $text"
            return insert.invoke()
        }
    }

    private inner class FakePlatform : DictationPlatform {
        val events = mutableListOf<String>()
        val sounds = mutableListOf<Sound>()
        var hasKey: suspend () -> Boolean = { true }
        var mayRecord = true
        var field: FakeField? = FakeField()
        var copy: () -> Unit = {}
        override var hasSounds = true

        override suspend fun hasKey() = hasKey.invoke()

        var timesKeyRefused = 0
            private set

        override fun onKeyRefused() {
            timesKeyRefused++
        }

        override fun openKeySettings() {
            events += "open key settings"
        }

        override fun mayRecord() = mayRecord

        override fun openMicrophoneSettings() {
            events += "open microphone settings"
        }

        override fun play(sound: Sound) {
            sounds += sound
        }

        override fun fieldInFocus() = field

        override fun copy(text: String) {
            copy.invoke()
            events += "copy $text"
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
