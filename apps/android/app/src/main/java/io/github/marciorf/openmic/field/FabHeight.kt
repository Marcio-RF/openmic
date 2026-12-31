package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.core.kinds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * The height that the user dragged the FAB to, one for all apps. The core
 * stores it, with the other settings. The [scope] has a single thread, which
 * also makes the calls.
 */
class FabHeight(
    private val scope: CoroutineScope,
    private val log: (String) -> Unit,
    /** The operation `changeSettings` of the core. */
    private val change: suspend (JsonElement) -> Unit,
) {
    private val state = MutableStateFlow<Int?>(null)
    private var isChosen = false

    /** In dp, from the top of the keyboard. Null until the user drags the FAB, or while the settings were not read. */
    val current: StateFlow<Int?> = state.asStateFlow()

    /** Takes what the core has stored, which may come after the user already dragged the FAB. */
    fun onSettings(settings: Settings) {
        if (isChosen) return
        state.value = settings.android.fabHeight
    }

    /** It is the height at once, also when it cannot be stored. */
    fun keep(dp: Int) {
        isChosen = true
        state.value = dp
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
