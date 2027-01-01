package io.github.marciorf.openmic.firstuse

import io.github.marciorf.openmic.groqkey.Check
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.groqkey.KeyState
import io.github.marciorf.openmic.groqkey.Saved
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import kotlinx.serialization.Serializable

/** One for each screen, in their order. */
enum class Step { WELCOME, GROQ_KEY, MICROPHONE, ACCESSIBILITY, LANGUAGE_AND_HISTORY, DONE }

/** Where the user is in the first use. Android keeps it, because a change of a permission may end the process. */
@Serializable
data class FirstUse(
    val step: Step = Step.WELCOME,
    /** The user came from the error of a Ditado in another app, and goes back there. */
    val isFromError: Boolean = false,
    private val accessibility: Visit = Visit.NONE,
) {
    /** To the screen of Android that has the Accessibility Service. */
    @Serializable
    enum class Visit { NONE, THERE, BACK }

    /** The user went there, and came back without turning it on. */
    val needsHelpWithAccessibility get() = accessibility == Visit.BACK

    /** Null after the last one. */
    fun next(): FirstUse? = Step.entries.getOrNull(step.ordinal + 1)?.let { copy(step = it) }

    /** Null when it leaves the first use. */
    fun previous(): FirstUse? =
        if (isFromError && step == Step.MICROPHONE) null else Step.entries.getOrNull(step.ordinal - 1)?.let { copy(step = it) }

    fun goesToAccessibility() = if (accessibility == Visit.NONE) copy(accessibility = Visit.THERE) else this

    /** The app is in front again. */
    fun isInFront() = if (accessibility == Visit.THERE) copy(accessibility = Visit.BACK) else this

    companion object {
        /** From the error of a Ditado. */
        val AT_MICROPHONE = FirstUse(Step.MICROPHONE, isFromError = true)
    }
}

/** Whether the user can go on from this step. */
fun Step.isReady(key: GroqKeyState, granted: Set<Permission>): Boolean = when (this) {
    // Without a connection too: nothing says that the key works, and a Ditado would not.
    Step.GROQ_KEY -> (key.saved as? Saved.Key)?.check == KeyState.Valid
    Step.MICROPHONE -> Permission.MICROPHONE in granted
    Step.ACCESSIBILITY -> Permission.ACCESSIBILITY in granted
    Step.WELCOME, Step.LANGUAGE_AND_HISTORY, Step.DONE -> true
}

/** The app knows a saved key, and nobody asked Groq about it since the service started. */
fun GroqKeyState.isToCheck(): Boolean = !busy && (saved as? Saved.Key)?.check == Check.NotChecked

/** Whether the app opens in the first use. Null while that is not known. */
fun opensFirstUse(options: OptionsState): Boolean? = when (options) {
    OptionsState.Loading -> null
    // The user may have been through it, and the settings say what is wrong.
    OptionsState.Unreadable -> false
    is OptionsState.Ready -> !options.settings.android.firstUseDone
}
