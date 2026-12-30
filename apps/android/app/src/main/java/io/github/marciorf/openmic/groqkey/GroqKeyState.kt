package io.github.marciorf.openmic.groqkey

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The answer of the operation `validateKey`: `KeyState` in `packages/core/src/key.ts`. */
@Serializable
sealed interface KeyState {
    @Serializable
    @SerialName("missing")
    data object Missing : KeyState

    /** What Groq, or the network, said about a key that exists. */
    @Serializable
    sealed interface OfSavedKey : KeyState, Check

    @Serializable
    @SerialName("valid")
    data object Valid : OfSavedKey

    /** Groq answered that it does not know the key. */
    @Serializable
    @SerialName("refused")
    data object Refused : OfSavedKey

    /** No network, or no answer in time. */
    @Serializable
    @SerialName("no-connection")
    data object NoConnection : OfSavedKey

    /** Groq answered something that says nothing about the key, such as 429 or 503. */
    @Serializable
    @SerialName("unverified")
    data class Unverified(val status: Int) : OfSavedKey
}

/** What is known about the saved key. */
sealed interface Check {
    data object NotChecked : Check

    data object Checking : Check

    /** The check itself did not work, so nothing is known about the key. */
    data object Failed : Check
}

sealed interface Saved {
    data object Loading : Saved

    data object None : Saved

    data object Unreadable : Saved

    data class Key(val last4: String, val check: Check) : Saved
}

enum class SaveError { MALFORMED, VAULT }

data class GroqKeyState(
    val saved: Saved = Saved.Loading,
    /** Of the last save. */
    val saveError: SaveError? = null,
    /** While it is true, a save and a check do nothing. */
    val busy: Boolean = false,
)
