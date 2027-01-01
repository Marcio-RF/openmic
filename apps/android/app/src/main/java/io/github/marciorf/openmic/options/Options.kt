package io.github.marciorf.openmic.options

import androidx.annotation.MainThread
import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.core.settingsIn
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

sealed interface OptionsState {
    data object Loading : OptionsState

    /** The app goes on without them, and they cannot be changed. */
    data object Unreadable : OptionsState

    data class Ready(
        val settings: Settings,
        /** What the user last tried to change, if it was not stored. */
        val failed: Option? = null,
    ) : OptionsState
}

/** What each section changes, and tells of when it fails. */
enum class Option { SOUNDS, LANGUAGES }

/**
 * The options of the user, always as the core has them stored: every read and
 * every change of the settings goes through here, one at a time, in the order
 * they come. The [scope] has a single thread, which also makes the calls.
 */
@MainThread
class Options(
    private val scope: CoroutineScope,
    private val log: (String) -> Unit,
    /** The operation `settings` of the core. */
    private val read: suspend () -> JsonElement,
    /** The operation `changeSettings` of the core. */
    private val store: suspend (JsonElement) -> JsonElement,
) {
    private val oneAtATime = Mutex()
    private val current = MutableStateFlow<OptionsState>(OptionsState.Loading)
    val state: StateFlow<OptionsState> = current.asStateFlow()

    /** For a Ditado. They are on by default, and as they last were while the options cannot be read. */
    var hasSounds = true
        private set

    /** Also when they are already there: with the language of the phone, the Idiomas that the user did not declare change too. */
    fun reload(): Job = scope.launch {
        oneAtATime.withLock {
            try {
                show(OptionsState.Ready(settingsIn(read())))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The settings could not be read: ${error.kinds()}")
                current.value = OptionsState.Unreadable
            }
        }
    }

    fun turnSounds(isOn: Boolean): Job = choose(Option.SOUNDS) { buildJsonObject { put("sounds", isOn) } }

    /**
     * The [edit] gets the languages with all the changes before it: those on the
     * screen may be older. There is always an Idioma principal, so it cannot take
     * the last one away.
     */
    fun changeLanguages(edit: (List<String>) -> List<String>): Job = choose(Option.LANGUAGES) { settings ->
        edit(settings.languages).takeUnless { it.isEmpty() }?.let { languages ->
            buildJsonObject { putJsonArray("languages") { languages.forEach(::add) } }
        }
    }

    /** For what is not an [Option]. Throws if it was not stored, and who asked for it tells the user. */
    suspend fun change(change: JsonElement) = oneAtATime.withLock {
        val settings = settingsIn(store(change))
        show(OptionsState.Ready(settings, (current.value as? OptionsState.Ready)?.failed))
    }

    /** If it is not stored, the first use opens by itself once more. */
    fun finishFirstUse(): Job = scope.launch {
        if ((current.value as? OptionsState.Ready)?.settings?.android?.firstUseDone == true) return@launch
        try {
            change(buildJsonObject { putJsonObject("android") { put("firstUseDone", true) } })
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The end of the first use was not stored: ${error.kinds()}")
        }
    }

    private fun choose(option: Option, changeOf: (Settings) -> JsonElement?): Job = scope.launch {
        oneAtATime.withLock {
            val ready = current.value as? OptionsState.Ready ?: return@launch
            val change = changeOf(ready.settings) ?: return@launch
            try {
                show(OptionsState.Ready(settingsIn(store(change))))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("An option could not be changed: ${error.kinds()}")
                current.value = ready.copy(failed = option)
            }
        }
    }

    private fun show(ready: OptionsState.Ready) {
        // First, because who follows the state may let a Ditado start.
        hasSounds = ready.settings.sounds
        current.value = ready
    }
}
