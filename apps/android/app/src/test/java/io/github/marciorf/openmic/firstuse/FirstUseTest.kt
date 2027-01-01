package io.github.marciorf.openmic.firstuse

import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.groqkey.Check
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.groqkey.KeyState
import io.github.marciorf.openmic.groqkey.SaveError
import io.github.marciorf.openmic.groqkey.Saved
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FirstUseTest {
    @Test
    fun `there are six steps, one after the other, and the same ones back`() {
        val forward = generateSequence(FirstUse()) { it.next() }.take(10).map { it.step }.toList()
        val expected = listOf(
            Step.WELCOME,
            Step.GROQ_KEY,
            Step.MICROPHONE,
            Step.ACCESSIBILITY,
            Step.LANGUAGE_AND_HISTORY,
            Step.DONE,
        )
        assertEquals(expected, forward)

        val back = generateSequence(FirstUse(Step.DONE)) { it.previous() }.take(10).map { it.step }.toList()
        assertEquals(expected.reversed(), back)
    }

    @Test
    fun `from the error of the microphone it starts there, and back leaves it, also after the next steps`() {
        val start = FirstUse.AT_MICROPHONE
        assertEquals(Step.MICROPHONE, start.step)
        assertTrue(start.isFromError)
        assertEquals(null, start.previous())

        val next = start.next()
        assertEquals(Step.ACCESSIBILITY, next?.step)
        assertEquals(start, next?.previous())
        assertEquals(null, next?.previous()?.previous())
    }

    @Test
    fun `the key step is only ready with a key that Groq took`() {
        val ready = mapOf(
            GroqKeyState() to false,
            GroqKeyState(Saved.None) to false,
            GroqKeyState(Saved.None, SaveError.MALFORMED) to false,
            GroqKeyState(Saved.Unreadable) to false,
            key(Check.NotChecked) to false,
            key(Check.Checking) to false,
            key(Check.Failed) to false,
            key(KeyState.Refused) to false,
            key(KeyState.NoConnection) to false,
            key(KeyState.Unverified(503)) to false,
            key(KeyState.Valid) to true,
        )

        assertEquals(ready, ready.mapValues { (key, _) -> Step.GROQ_KEY.isReady(key, ALL) })
    }

    @Test
    fun `each permission step waits for its own permission`() {
        val none = emptySet<Permission>()
        val microphone = setOf(Permission.MICROPHONE)
        val accessibility = setOf(Permission.ACCESSIBILITY)
        fun ready(step: Step) = listOf(none, microphone, accessibility, ALL).map { step.isReady(GroqKeyState(), it) }

        assertEquals(listOf(false, true, false, true), ready(Step.MICROPHONE))
        assertEquals(listOf(false, false, true, true), ready(Step.ACCESSIBILITY))
    }

    @Test
    fun `the other steps wait for nothing`() {
        for (step in listOf(Step.WELCOME, Step.LANGUAGE_AND_HISTORY, Step.DONE)) {
            assertTrue("$step", step.isReady(GroqKeyState(), emptySet()))
        }
    }

    @Test
    fun `the help with the Accessibility Service comes only after the user was there, and stays`() {
        val step = FirstUse(Step.ACCESSIBILITY)
        assertFalse(step.needsHelpWithAccessibility)
        assertFalse(step.isInFront().needsHelpWithAccessibility)

        // The screen of Android is still opening.
        val there = step.goesToAccessibility()
        assertFalse(there.needsHelpWithAccessibility)

        val back = there.isInFront()
        assertTrue(back.needsHelpWithAccessibility)
        assertTrue(back.goesToAccessibility().needsHelpWithAccessibility)
        assertTrue(back.isInFront().needsHelpWithAccessibility)
        assertEquals(true, back.previous()?.next()?.needsHelpWithAccessibility)
    }

    @Test
    fun `all of it comes back after Android ends the process`() {
        val there = checkNotNull(FirstUse.AT_MICROPHONE.next()).goesToAccessibility()

        val restored = Json.decodeFromString<FirstUse>(Json.encodeToString(there))

        assertEquals(there, restored)
        assertTrue(restored.isInFront().needsHelpWithAccessibility)
    }

    @Test
    fun `only a saved key that nobody checked is checked by itself`() {
        assertTrue(key(Check.NotChecked).isToCheck())
        assertFalse(key(Check.NotChecked).copy(busy = true).isToCheck())
        for (state in listOf(
            GroqKeyState(),
            GroqKeyState(Saved.None),
            key(Check.Checking),
            key(Check.Failed),
            key(KeyState.NoConnection),
            key(KeyState.Refused),
            key(KeyState.Valid),
        )) {
            assertFalse("$state", state.isToCheck())
        }
    }

    @Test
    fun `the app opens in the first use until its end, and not because the settings cannot be read`() {
        assertEquals(null, opensFirstUse(OptionsState.Loading))
        assertEquals(true, opensFirstUse(ready(firstUseDone = false)))
        assertEquals(false, opensFirstUse(ready(firstUseDone = true)))
        assertEquals(false, opensFirstUse(OptionsState.Unreadable))
    }

    private fun key(check: Check) = GroqKeyState(Saved.Key("1234", check))

    private fun ready(firstUseDone: Boolean) =
        OptionsState.Ready(Settings(sounds = true, listOf("pt"), history = true, Settings.Android(null, firstUseDone)))

    private companion object {
        val ALL = Permission.entries.toSet()
    }
}
