package io.github.marciorf.openmic.dictation

import io.github.marciorf.openmic.core.wire
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.widget.Notice
import io.github.marciorf.openmic.widget.Problem
import io.github.marciorf.openmic.widget.Widget
import io.github.marciorf.openmic.widget.WidgetState
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Runs `packages/core/wire/dictation-session.json` against the session: the rules
 * of a Ditado that are the same on Windows, whose `session_cases.rs` runs the same
 * cases. A step, a state or a field that is not known here fails.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DictationSessionTest {
    @get:Rule
    val temporary = TemporaryFolder()

    @Test
    fun `the rules of a Ditado are those of Windows`() {
        val cases = Json.decodeFromJsonElement<Cases>(wire("dictation-session.json")).cases
        assertTrue("the file has no cases", cases.isNotEmpty())
        val failures = cases.mapNotNull { case ->
            val error = runCatching { run(case) }.exceptionOrNull() ?: return@mapNotNull null
            "rule ${case.rule}, ${case.description}: ${error.message}"
        }
        // In one line: `break.ts` only prints the first.
        assertTrue(failures.joinToString("; "), failures.isEmpty())
    }

    private fun run(case: Case) = runTest {
        val scope = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler))
        try {
            App(this, scope, FakeRecorder(temporary.newFolder())).run(case)
        } finally {
            scope.cancel()
        }
    }

    /** The session, and what is around it. */
    private class App(private val test: TestScope, scope: CoroutineScope, private val recorder: FakeRecorder) {
        private val platform = FakePlatform()
        private val coreWasAskedAbout = mutableListOf<Int>()

        /** The answer to the last request. */
        private var request: CompletableDeferred<DictationResult>? = null

        /** Of the next text, if the step says it. */
        private var fieldTakesIt: Boolean? = null
        private var clipboardTakesIt: Boolean? = null
        private val inField = mutableListOf<String>()
        private val inClipboard = mutableListOf<String>()

        /** The session takes what the field throws for one that does not take the text. */
        private var unsaid: String? = null

        private val dictation = Dictation(
            scope,
            platform,
            recorder,
            {
                coreWasAskedAbout += numberOf(it.reference)
                CompletableDeferred<DictationResult>().also { request = it }.await()
            },
            test.testScheduler.timeSource,
            log = {},
        )

        init {
            platform.field?.insert = { text ->
                val takesIt = fieldTakesIt
                if (takesIt == null) unsaid = "the step does not say whether the field takes the text"
                if (takesIt == true) inField += text
                takesIt == true
            }
            platform.copy = { text ->
                val takesIt = clipboardTakesIt
                if (takesIt == null) unsaid = "the step does not say whether the clipboard takes the text"
                if (takesIt != true) throw SecurityException()
                inClipboard += text
            }
            dictation.onFab(Fab.Shown(x = 890, y = 1310))
        }

        fun run(case: Case) {
            case.steps.forEachIndexed { index, step ->
                fieldTakesIt = null
                clipboardTakesIt = null
                act(step)
                test.runCurrent()
                unsaid?.let { error("step ${index + 1}: $it") }
                assertEquals("step ${index + 1}", step.widget, nameOf((dictation.widget.value as Widget.Shown).state))
            }
            val audiosKept = recorder.files.map(::numberOf).toSet()
            assertEquals("the end", case.expect, Expected(coreWasAskedAbout, audiosKept, inField, inClipboard))
        }

        private fun act(step: Step) = when (step) {
            is Step.Start -> {
                recorder.opening = { if (!step.microphoneOpens) throw MicrophoneException(IOException()) }
                // The fake ends by itself a recording that it knows will break.
                recorder.cutBy = null
                dictation.onTouch()
            }
            is Step.Finish -> {
                recorder.cutBy = if (step.isCut) IOException() else null
                recorder.durationMs = if (step.heard == Heard.TOO_SHORT) 100 else 4_200
                recorder.loudnessDb = if (step.heard == Heard.SILENCE) -100 else -30
                dictation.onFinish()
            }
            is Step.Cancel -> dictation.onCancel()
            is Step.Answer -> {
                fieldTakesIt = step.fieldTakesIt
                clipboardTakesIt = step.clipboardTakesIt
                check(request?.complete(step.with) == true) { "the core was not asked" }
            }
            is Step.Act -> {
                fieldTakesIt = step.fieldTakesIt
                clipboardTakesIt = step.clipboardTakesIt
                dictation.onAct()
            }
            is Step.Discard -> dictation.onDiscard()
            is Step.Read -> test.advanceTimeBy(
                when ((dictation.widget.value as Widget.Shown).state) {
                    WidgetState.Done -> 801L
                    is WidgetState.Told -> 4_001L
                    else -> error("there is nothing to read")
                },
            )
            is Step.Wait -> test.advanceTimeBy(step.seconds * 1_000)
        }

        private fun numberOf(recording: String) = recording.removePrefix("recording-").toInt()
    }

    @Serializable
    private class Cases(val cases: List<Case>)

    @Serializable
    private class Case(
        /** Its number in the list of the issue #94, which has each rule in words. */
        val rule: Int,
        val description: String,
        val steps: List<Step>,
        val expect: Expected,
    )

    /** What happens, and what the Widget shows right after it. */
    @OptIn(ExperimentalSerializationApi::class)
    @Serializable
    @JsonClassDiscriminator("do")
    private sealed interface Step {
        val widget: String

        /** The user starts a Ditado, in a field. */
        @Serializable
        @SerialName("start")
        class Start(val microphoneOpens: Boolean = true, override val widget: String) : Step

        /** The user concludes the recording, which may have broken before its end. */
        @Serializable
        @SerialName("finish")
        class Finish(val heard: Heard = Heard.SPEECH, val isCut: Boolean = false, override val widget: String) : Step

        @Serializable
        @SerialName("cancel")
        class Cancel(override val widget: String) : Step

        /** The core answers the last request, even if nobody waits for it any more. */
        @Serializable
        @SerialName("answer")
        class Answer(
            val with: DictationResult,
            val fieldTakesIt: Boolean? = null,
            val clipboardTakesIt: Boolean? = null,
            override val widget: String,
        ) : Step

        /** The main button of the error. */
        @Serializable
        @SerialName("act")
        class Act(
            val fieldTakesIt: Boolean? = null,
            val clipboardTakesIt: Boolean? = null,
            override val widget: String,
        ) : Step

        /** The other button of the error. */
        @Serializable
        @SerialName("discard")
        class Discard(override val widget: String) : Step

        /** The user had the time to see what goes away by itself. */
        @Serializable
        @SerialName("read")
        class Read(override val widget: String) : Step

        @Serializable
        @SerialName("wait")
        class Wait(val seconds: Long, override val widget: String) : Step
    }

    @Serializable
    private enum class Heard {
        @SerialName("speech")
        SPEECH,

        @SerialName("too-short")
        TOO_SHORT,

        @SerialName("silence")
        SILENCE,
    }

    /** At the end of the case. The recordings go by their order, from 1 on. */
    @Serializable
    private data class Expected(
        val coreWasAskedAbout: List<Int>,
        val audiosKept: Set<Int>,
        val inField: List<String>,
        val inClipboard: List<String>,
    )

    private companion object {
        /** As `widget` has it in the file. */
        fun nameOf(state: WidgetState): String = when (state) {
            WidgetState.Fab -> "rest"
            WidgetState.Recording -> "recording"
            is WidgetState.Processing -> "processing"
            WidgetState.Done -> "done"
            is WidgetState.Told -> when (state.notice) {
                Notice.COPIED -> "notice:copied"
                Notice.COPIED_WITHOUT_CLEANUP -> "notice:copied-without-cleanup"
                Notice.END_MISSING -> "notice:end-missing"
                Notice.NOTHING_HEARD -> "notice:nothing-heard"
                Notice.INSERTED_WITHOUT_CLEANUP -> "notice:inserted-without-cleanup"
                Notice.CLEANUP_UNAVAILABLE -> "notice:cleanup-unavailable"
                Notice.PASSWORD_FIELD -> "a notice that is not in the cases"
            }
            is WidgetState.Failed -> when (val problem = state.problem) {
                Problem.NoConnection -> "error:no-connection"
                is Problem.RateLimited -> "error:rate-limited" + (problem.minutes?.let { ":$it" } ?: "")
                is Problem.KeyRefused -> "error:key-refused"
                Problem.Unavailable -> "error:unavailable"
                Problem.TextLost -> "error:text-lost"
                Problem.Microphone -> "error:microphone"
                Problem.RecordingFailed -> "error:recording-failed"
            }
            is WidgetState.Ending -> "a state that is not in the cases"
        }
    }
}
