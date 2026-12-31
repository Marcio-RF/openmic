package io.github.marciorf.openmic.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement

/** `Settings` in `packages/core/src/settings.ts`, with what the app uses of it. */
@Serializable
data class Settings(
    /** Short sounds when a recording begins and ends. */
    val sounds: Boolean,
    val android: Android,
) {
    @Serializable
    data class Android(
        /** In dp, from the top of the keyboard. Null if the user never dragged the FAB. */
        val fabHeight: Int?,
    )
}

/** In the answer of the operation `settings` of the core. */
fun settingsIn(answer: JsonElement): Settings = json.decodeFromJsonElement(answer)

private val json = Json { ignoreUnknownKeys = true }
