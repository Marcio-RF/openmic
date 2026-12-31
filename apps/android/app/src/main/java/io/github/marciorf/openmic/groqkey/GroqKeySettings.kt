package io.github.marciorf.openmic.groqkey

import androidx.annotation.MainThread
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The Chave Groq of the user, as the settings show it. It reads the [vault] at
 * once. It does not ask Groq, with [validate], before a save or a [check].
 *
 * The [scope] has a single thread, which also makes the calls.
 */
@MainThread
class GroqKeySettings(
    private val scope: CoroutineScope,
    private val vault: KeyVault,
    private val validate: suspend () -> KeyState,
) {
    private val current = MutableStateFlow(GroqKeyState())
    val state: StateFlow<GroqKeyState> = current.asStateFlow()

    init {
        alone { show(read()) }
    }

    /** Takes what the user typed to the vault, then checks it with Groq. Do not keep or log [text]. */
    fun save(text: String): Job = alone {
        current.update { it.copy(saveError = null) }
        val key = GroqKey.parse(text)
        if (key == null) {
            current.update { it.copy(saveError = SaveError.MALFORMED) }
            return@alone
        }
        try {
            vault.save(key)
        } catch (_: VaultException) {
            val saved = read()
            current.update { it.copy(saved = saved, saveError = SaveError.VAULT) }
            return@alone
        }
        check(key.last4)
    }

    /** Asks Groq about the saved key, if there is one. */
    fun check(): Job = alone {
        val saved = state.value.saved
        if (saved is Saved.Key) check(saved.last4)
    }

    /** Groq did not take the saved key in a Ditado. It says nothing against a check in progress, which is newer. */
    fun onRefused() {
        val saved = state.value.saved
        if (saved is Saved.Key && !state.value.busy) show(saved.copy(check = KeyState.Refused))
    }

    private suspend fun check(last4: String) {
        show(Saved.Key(last4, Check.Checking))
        val saved = try {
            when (val answer = validate()) {
                KeyState.Missing -> Saved.None
                is KeyState.OfSavedKey -> Saved.Key(last4, answer)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            Saved.Key(last4, Check.Failed)
        }
        show(saved)
    }

    private suspend fun read(): Saved = try {
        vault.read()?.let { Saved.Key(it.last4, Check.NotChecked) } ?: Saved.None
    } catch (_: VaultException) {
        Saved.Unreadable
    }

    private fun show(saved: Saved) = current.update { it.copy(saved = saved) }

    /** One at a time, so that no answer is about an older key. */
    private fun alone(action: suspend () -> Unit): Job {
        if (state.value.busy) return Job().apply { complete() }
        current.update { it.copy(busy = true) }
        return scope.launch {
            try {
                action()
            } finally {
                current.update { it.copy(busy = false) }
            }
        }
    }
}
