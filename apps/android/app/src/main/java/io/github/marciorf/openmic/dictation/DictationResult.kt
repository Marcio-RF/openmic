package io.github.marciorf.openmic.dictation

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** `DictationResult` in `packages/core/src/dictation.ts`, with what the app uses of it. */
@Serializable
sealed interface DictationResult {
    @Serializable
    @SerialName("text")
    data class Text(
        /** Empty when no words were heard. */
        val text: String,
        val warnings: List<Warning> = emptyList(),
        /** Its item of the Histórico, if there is one. */
        val historyId: Long? = null,
    ) : DictationResult {
        /** Without the text, which must not end up in a log. */
        override fun toString() = "Text(warnings=$warnings, historyId=$historyId)"
    }

    @Serializable
    @SerialName("no-connection")
    data object NoConnection : DictationResult

    @Serializable
    @SerialName("rate-limited")
    data class RateLimited(val retryAfterSeconds: Double? = null) : DictationResult

    @Serializable
    @SerialName("key-refused")
    data object KeyRefused : DictationResult

    @Serializable
    @SerialName("key-missing")
    data object KeyMissing : DictationResult

    @Serializable
    @SerialName("unavailable")
    data class Unavailable(val status: Int) : DictationResult

    @Serializable
    enum class Warning {
        @SerialName("inserted-without-cleanup")
        INSERTED_WITHOUT_CLEANUP,

        @SerialName("cleanup-unavailable")
        CLEANUP_UNAVAILABLE,
    }
}
