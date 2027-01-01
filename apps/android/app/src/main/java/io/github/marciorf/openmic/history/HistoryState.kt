package io.github.marciorf.openmic.history

import kotlinx.serialization.Serializable

/** `HistoryItem` in `packages/core/src/history.ts`: a Ditado that had a text. */
@Serializable
data class HistoryItem(
    val id: Long,
    /** Milliseconds since the Unix epoch. */
    val at: Long,
    /** The final text. */
    val text: String,
    /** The text before the Limpeza. */
    val rawText: String,
    /** A Whisper code. */
    val language: String,
    /** Whether [text] went through the Limpeza. */
    val cleaned: Boolean,
) {
    /** Without the texts, which must not end up in a log. */
    override fun toString() = "HistoryItem(id=$id)"
}

sealed interface HistoryItems {
    data object Loading : HistoryItems

    data object Unreadable : HistoryItems

    /** The newest first. */
    data class Read(val items: List<HistoryItem>) : HistoryItems
}

/** What is only done after the user confirms it. */
enum class Question { TURN_OFF, CLEAR }

enum class Failure { TURN_ON, TURN_OFF, CLEAR }

/** How the last action on an item ended, if that does not show by itself. */
data class ItemNote(val id: Long, val kind: Kind) {
    enum class Kind { COPIED, NOT_COPIED, NOT_DELETED }
}

data class HistoryState(
    val items: HistoryItems = HistoryItems.Loading,
    val question: Question? = null,
    /** Of the last action. */
    val failure: Failure? = null,
    val note: ItemNote? = null,
)
