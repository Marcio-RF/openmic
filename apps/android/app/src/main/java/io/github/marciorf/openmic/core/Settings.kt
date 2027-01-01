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
    /** The Idiomas do usuário: Whisper codes, never empty. The first is the Idioma principal. */
    val languages: List<String>,
    /** Whether the Histórico keeps the Ditados. */
    val history: Boolean,
    val android: Android,
) {
    @Serializable
    data class Android(
        /** In dp, from the top of the keyboard. Null if the user never dragged the FAB. */
        val fabHeight: Int?,
        /** The user got to the end of the first use, which then no longer opens by itself. */
        val firstUseDone: Boolean,
    )
}

/** In the answer of the operations `settings` and `changeSettings` of the core. */
fun settingsIn(answer: JsonElement): Settings = coreJson.decodeFromJsonElement(answer)

/** For the answers of the core, which may have more than the app uses. */
internal val coreJson = Json { ignoreUnknownKeys = true }
