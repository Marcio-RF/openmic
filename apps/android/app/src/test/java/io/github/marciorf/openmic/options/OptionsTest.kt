package io.github.marciorf.openmic.options

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.Documents
import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.core.settingsIn
import io.github.marciorf.openmic.core.withRealCore
import io.github.marciorf.openmic.languages.movedUp
import io.github.marciorf.openmic.languages.with
import io.github.marciorf.openmic.languages.without
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.joinAll
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the real core, which stores the settings. */
class OptionsTest {
    private val documents = Documents()
    private val logged = mutableListOf<String>()

    @Test
    fun `the options are those that the core has, and not known before`() = withRealCore(documents) { core ->
        val options = options(core)
        assertEquals(OptionsState.Loading, options.state.value)

        options.reload().join()

        assertEquals(OptionsState.Ready(INITIAL), options.state.value)
        assertTrue(options.hasSounds)
    }

    @Test
    fun `the sounds that the user turns off are off at once, and after a restart`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()

        options.turnSounds(false).join()

        assertEquals(OptionsState.Ready(INITIAL.copy(sounds = false)), options.state.value)
        assertFalse(options.hasSounds)
        val restarted = options(core)
        restarted.reload().join()
        assertFalse(restarted.hasSounds)
        restarted.turnSounds(true).join()
        assertTrue(restarted.hasSounds)
    }

    @Test
    fun `a change that is not stored leaves the options as they were, and says so until one that is`() =
        withRealCore(documents) { core ->
            val options = options(core)
            options.reload().join()
            documents.isFull = true

            options.turnSounds(false).join()
            assertEquals(OptionsState.Ready(INITIAL, failed = Option.SOUNDS), options.state.value)
            assertTrue(options.hasSounds)

            options.changeLanguages { it.with("en") }.join()
            assertEquals(OptionsState.Ready(INITIAL, failed = Option.LANGUAGES), options.state.value)
            assertEquals(2, logged.size)
            assertFalse("$logged", logged.any { "Olá" in it })

            documents.isFull = false
            options.turnSounds(false).join()
            assertEquals(OptionsState.Ready(INITIAL.copy(sounds = false)), options.state.value)
        }

    @Test
    fun `options that cannot be read are not changed, and the last sounds go on`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()
        options.turnSounds(false).join()
        documents.stored["settings"] = JsonPrimitive("not settings")

        options.reload().join()
        assertEquals(OptionsState.Unreadable, options.state.value)
        assertFalse(options.hasSounds)

        options.turnSounds(true).join()
        assertEquals(OptionsState.Unreadable, options.state.value)
        assertEquals(JsonPrimitive("not settings"), documents.stored["settings"])
    }

    @Test
    fun `quick changes of the languages each start from the one before`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()

        listOf(
            options.changeLanguages { it.with("en") },
            options.changeLanguages { it.with("fr") },
            options.changeLanguages { it.movedUp("fr") },
            options.changeLanguages { it.movedUp("fr") },
            options.changeLanguages { it.without("en") },
        ).joinAll()

        assertEquals(listOf("fr", "pt"), languages(options))
        assertEquals(listOf("fr", "pt"), settingsIn(core.call("settings")).languages)
    }

    @Test
    fun `the last language stays, without a failure`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()

        options.changeLanguages { it.without("pt") }.join()

        assertEquals(OptionsState.Ready(INITIAL), options.state.value)
        assertEquals(emptyList<String>(), logged)
    }

    @Test
    fun `a change of another part of the app shows, and does not hide a failure`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()
        documents.isFull = true
        options.turnSounds(false).join()
        documents.isFull = false

        options.change(buildJsonObject { put("history", false) })
        options.change(buildJsonObject { putJsonObject("android") { put("fabHeight", 212) } })

        val settings = INITIAL.copy(history = false, android = INITIAL.android.copy(fabHeight = 212))
        assertEquals(OptionsState.Ready(settings, failed = Option.SOUNDS), options.state.value)
    }

    @Test
    fun `a change of another part of the app that fails is told to it`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()
        documents.isFull = true

        assertTrue(runCatching { options.change(buildJsonObject { put("history", false) }) }.isFailure)

        assertEquals(OptionsState.Ready(INITIAL), options.state.value)
    }

    @Test
    fun `the end of the first use is stored, and leaves the rest as it was`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()
        options.changeLanguages { it.with("en") }.join()

        options.finishFirstUse().join()

        val settings = INITIAL.copy(languages = listOf("pt", "en"), android = INITIAL.android.copy(firstUseDone = true))
        assertEquals(OptionsState.Ready(settings), options.state.value)
        assertEquals(settings, settingsIn(core.call("settings")))
    }

    @Test
    fun `an end of the first use that is not stored goes to the log, and ends nothing`() = withRealCore(documents) { core ->
        val options = options(core)
        options.reload().join()
        documents.isFull = true

        options.finishFirstUse().join()

        assertEquals(OptionsState.Ready(INITIAL), options.state.value)
        assertEquals(1, logged.size)
        assertFalse("$logged", "Olá" in logged.single())
    }

    private fun languages(options: Options) = (options.state.value as? OptionsState.Ready)?.settings?.languages

    private fun CoroutineScope.options(core: Core) =
        Options(this, logged::add, { core.call("settings") }) { core.call("changeSettings", it) }

    private companion object {
        val INITIAL = Settings(sounds = true, languages = listOf("pt"), history = true, Settings.Android(fabHeight = null, firstUseDone = false))
    }
}
