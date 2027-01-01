package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.core.kinds
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** Where the FAB rests over the keyboard, as far as the app knows. */
sealed interface RestingHeight {
    /** The core did not answer yet, and nobody knows if the user ever dragged the FAB. */
    data object NotRead : RestingHeight

    /** The user never dragged the FAB, or what is stored could not be read. */
    data object Default : RestingHeight

    /** From the top of the keyboard. */
    data class Dragged(val dp: Int) : RestingHeight
}

/**
 * How long the FAB may wait for the settings. On the emulator they took about
 * 4 s after a cold start. If the answer comes even later, the FAB moves then.
 */
private val READ_LIMIT = 15.seconds

/**
 * The height that the user dragged the FAB to, one for all apps. The core
 * stores it, with the other settings. The [scope] has a single thread, which
 * also makes the calls.
 */
class FabHeight(
    private val scope: CoroutineScope,
    private val log: (String) -> Unit,
    /** `change` of `Options`: throws if it was not stored. */
    private val change: suspend (JsonElement) -> Unit,
) {
    private val state = MutableStateFlow<RestingHeight>(RestingHeight.NotRead)
    private var isChosen = false

    private val limit = scope.launch {
        delay(READ_LIMIT)
        log("The settings take too long to be read, and the FAB shows at its default height")
        onReadFailed()
    }

    val current: StateFlow<RestingHeight> = state.asStateFlow()

    /** Takes what the core has stored, which may come after the user already dragged the FAB. */
    fun onSettings(settings: Settings) {
        limit.cancel()
        if (isChosen) return
        state.value = settings.android.fabHeight?.let(RestingHeight::Dragged) ?: RestingHeight.Default
    }

    /** The FAB must not stay hidden: it shows at the default height. */
    fun onReadFailed() {
        limit.cancel()
        if (state.value == RestingHeight.NotRead) state.value = RestingHeight.Default
    }

    /** It is the height at once, also when it cannot be stored. */
    fun keep(dp: Int) {
        limit.cancel()
        isChosen = true
        state.value = RestingHeight.Dragged(dp)
        scope.launch {
            try {
                change(buildJsonObject { putJsonObject("android") { put("fabHeight", dp) } })
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The height of the FAB could not be stored: ${error.kinds()}")
            }
        }
    }
}
