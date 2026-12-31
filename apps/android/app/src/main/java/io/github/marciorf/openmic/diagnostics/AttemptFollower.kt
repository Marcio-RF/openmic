package io.github.marciorf.openmic.diagnostics

import io.github.marciorf.openmic.field.EditableField
import io.github.marciorf.openmic.field.FocusedField
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Follows the field of the last insertion, to show what the app did with the
 * text. Only the dev and fake variants have it.
 */
class AttemptFollower {
    private var followed: Pair<EditableField, () -> FocusedField?>? = null

    /** [focused] says what [field] is now. Null when it lost the focus, or is gone. */
    fun follow(attempt: InsertionAttempt, field: EditableField, focused: () -> FocusedField?) {
        lastState.value = attempt
        followed = field to focused
    }

    /** The text of some field changed. */
    fun onTextChanged() {
        val (field, focused) = followed ?: return
        val attempt = lastState.value ?: return
        val now = focused()
        if (now?.secret == true) return forget()
        val text = if (now == null) null else field.read()?.text
        val next = attempt.follow(now, text, System.currentTimeMillis())
        if (next == null) followed = null else lastState.value = next
    }

    /** Also the attempt, which has the text of a field. */
    fun forget() {
        followed = null
        lastState.value = null
    }

    companion object {
        private val lastState = MutableStateFlow<InsertionAttempt?>(null)

        /** The last insertion. It stays only in memory and while the Accessibility Service is on, because it has the text of a field. */
        val last: StateFlow<InsertionAttempt?> = lastState.asStateFlow()
    }
}
