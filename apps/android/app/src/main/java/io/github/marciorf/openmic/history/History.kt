package io.github.marciorf.openmic.history

import androidx.annotation.MainThread
import io.github.marciorf.openmic.core.coreJson
import io.github.marciorf.openmic.core.kinds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * The Histórico, as the settings show it: always what the core has stored, also
 * after an action that failed. Whether it is on is in the options of the user.
 * The [scope] has a single thread, which also makes the calls.
 */
@MainThread
class History(
    private val scope: CoroutineScope,
    /** Never gets what was said. */
    private val log: (String) -> Unit,
    /** An operation of the core. */
    private val call: suspend (operation: String, input: JsonElement) -> JsonElement,
    /** Stores whether it is on. Off, the core also deletes all that it has. */
    private val store: suspend (isOn: Boolean) -> Unit,
    /** Leaves the text in the clipboard. */
    private val copyText: (String) -> Unit,
) {
    private val current = MutableStateFlow(HistoryState())
    val state: StateFlow<HistoryState> = current.asStateFlow()

    private var lastRead = 0

    /** For each start of the service, because the core then deletes the Ditados that are too old, and for each look at the settings. */
    fun reload(): Job = scope.launch { read() }

    /** Off, it only asks the user. */
    fun turn(isOn: Boolean): Job {
        if (isOn) return act({ it.copy(failure = Failure.TURN_ON) }) { store(true) }
        current.update { it.copy(question = Question.TURN_OFF) }
        return Job().apply { complete() }
    }

    /** As [turn], but with no question when there is nothing to delete. */
    fun turnInFirstUse(isOn: Boolean): Job {
        if (isOn) return turn(true)
        return scope.launch {
            // A Ditado may have come since the last read.
            read()
            if (state.value.items == HistoryItems.Read(emptyList())) turnOff().join() else turn(false)
        }
    }

    fun askToClear() = current.update { it.copy(question = Question.CLEAR) }

    fun answer(isConfirmed: Boolean): Job {
        val question = state.value.question
        current.update { it.copy(question = null) }
        return when (question.takeIf { isConfirmed }) {
            Question.TURN_OFF -> turnOff()
            Question.CLEAR -> act({ it.copy(failure = Failure.CLEAR) }) { call("clearHistory", JsonNull) }
            null -> Job().apply { complete() }
        }
    }

    private fun turnOff() = act({ it.copy(failure = Failure.TURN_OFF) }) { store(false) }

    fun delete(id: Long): Job = act({ it.copy(note = ItemNote(id, ItemNote.Kind.NOT_DELETED)) }) {
        call("deleteHistoryItem", JsonPrimitive(id))
    }

    /** One of the texts of the item with that [id]. */
    fun copy(id: Long, text: String) {
        val kind = try {
            copyText(text)
            ItemNote.Kind.COPIED
        } catch (error: Exception) {
            log("A text of the Histórico could not be copied: ${error.kinds()}")
            ItemNote.Kind.NOT_COPIED
        }
        current.update { it.copy(note = ItemNote(id, kind)) }
    }

    private fun act(ifFailed: (HistoryState) -> HistoryState, action: suspend () -> Unit): Job = scope.launch {
        current.update { it.copy(failure = null, note = null) }
        try {
            action()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The Histórico could not be changed: ${error.kinds()}")
            current.update(ifFailed)
        }
        // Also then: to turn it off may have deleted all, and failed after that.
        read()
    }

    private suspend fun read() {
        val thisRead = ++lastRead
        val items = try {
            HistoryItems.Read(coreJson.decodeFromJsonElement(call("history", JsonNull)))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log("The Histórico could not be read: ${error.kinds()}")
            HistoryItems.Unreadable
        }
        // A newer one has what changed meanwhile.
        if (thisRead == lastRead) current.update { it.copy(items = items) }
    }
}
