package io.github.marciorf.openmic.dictionary

import androidx.annotation.MainThread
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.marciorf.openmic.core.CallCore
import io.github.marciorf.openmic.core.coreJson
import io.github.marciorf.openmic.core.kinds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** What the form has. */
data class Draft(
    val spelling: String = "",
    /** One in each line, since a comma may be part of one. */
    val heardForms: String = "",
)

sealed interface StoredTerms {
    data object Loading : StoredTerms

    /** Nothing can be changed. */
    data object Unreadable : StoredTerms

    /** In the order they came in. */
    data class Read(val terms: List<Term>) : StoredTerms
}

/** Why the last change was not made. */
sealed interface TermProblem {
    /** It could not be stored. */
    data object Failed : TermProblem
}

data class TermListState(
    val stored: StoredTerms = StoredTerms.Loading,
    /** The spelling that the Termo in the form has until now. Null for a new one. */
    val editing: String? = null,
    val problem: TermProblem? = null,
    /** While it is true, only [TermList.write] and [TermList.reload] do something. */
    val busy: Boolean = false,
)

/**
 * The Dicionário, as the settings show it. It reads it at once. What the user
 * wrote in the form stays here, so it outlives the screen.
 *
 * The [scope] has a single thread, which also makes the calls.
 */
@MainThread
class TermList(
    private val scope: CoroutineScope,
    private val call: CallCore,
    private val log: (String) -> Unit,
) {
    private val current = MutableStateFlow(TermListState())
    val state: StateFlow<TermListState> = current.asStateFlow()

    /** Of Compose and not in [state], which would get to the field late, and mix what is typed fast. */
    var draft by mutableStateOf(Draft())
        private set

    /** A read that began before the last one, or before the last change, is of no use. */
    private var lastRead = 0

    init {
        reload()
    }

    /** For when something else changed the Dicionário. The form stays as it is. */
    fun reload(): Job {
        val read = ++lastRead
        return scope.launch {
            val stored = try {
                StoredTerms.Read(terms())
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The Dicionário could not be read: ${error.kinds()}")
                StoredTerms.Unreadable
            }
            if (read == lastRead) current.update { it.copy(stored = stored) }
        }
    }

    fun write(draft: Draft) {
        this.draft = draft
    }

    /** Puts the Termo in the form, in the place of what was there. */
    fun edit(spelling: String) {
        val (stored, _, _, busy) = state.value
        if (busy || stored !is StoredTerms.Read) return
        val term = stored.terms.find { it.spelling == spelling } ?: return
        draft = Draft(spelling, term.heardForms.joinToString("\n"))
        current.update { it.copy(editing = spelling, problem = null) }
    }

    fun cancelEdit() {
        if (!state.value.busy) emptyForm()
    }

    /** Adds or changes the Termo of the form. */
    fun save(): Job = alone {
        val editing = state.value.editing
        val term = buildJsonObject {
            put("spelling", draft.spelling)
            putJsonArray("heardForms") { draft.heardForms.split("\n").forEach(::add) }
        }
        val change: TermChange = if (editing == null) {
            ask("addTerm", term)
        } else {
            ask("editTerm", buildJsonObject {
                put("spelling", editing)
                put("term", term)
            })
        }
        when (change) {
            is TermChange.Stored -> {
                show(change.terms)
                emptyForm()
            }
            is TermChange.Refused -> {
                if (change.refusal == TermRefusal.NotFound) {
                    show(terms())
                    // What is in the form can still go in as a new Termo.
                    current.update { it.copy(editing = null) }
                }
                current.update { it.copy(problem = change.refusal) }
            }
        }
    }

    fun remove(spelling: String): Job = alone {
        show(ask("removeTerm", JsonPrimitive(spelling)))
        if (state.value.editing == spelling) emptyForm()
    }

    private suspend fun terms(): List<Term> = ask("dictionary", JsonNull)

    /** Not in the thread of the screen: there may be thousands of Termos. */
    private suspend inline fun <reified T> ask(operation: String, input: JsonElement): T {
        val answer = call(operation, input)
        return withContext(Dispatchers.Default) { coreJson.decodeFromJsonElement(answer) }
    }

    /** After a change. A read that is still on its way may not have it. */
    private fun show(terms: List<Term>) {
        lastRead++
        current.update { it.copy(stored = StoredTerms.Read(terms)) }
    }

    private fun emptyForm() {
        draft = Draft()
        current.update { it.copy(editing = null, problem = null) }
    }

    /** One at a time, so that a second touch does not repeat the first. */
    private fun alone(action: suspend () -> Unit): Job {
        if (state.value.busy) return Job().apply { complete() }
        current.update { it.copy(busy = true, problem = null) }
        return scope.launch {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The Dicionário could not be changed: ${error.kinds()}")
                current.update { it.copy(problem = TermProblem.Failed) }
            } finally {
                current.update { it.copy(busy = false) }
            }
        }
    }
}
