package io.github.marciorf.openmic.diagnostics

import android.view.accessibility.AccessibilityNodeInfo
import io.github.marciorf.openmic.field.EditableField
import io.github.marciorf.openmic.field.FocusedField
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Follows the field of the last insertion, to show what the app did with the
 * text. Only the dev and fake variants have it.
 */
class AttemptFollower(
    /** Null when it lost the focus, or is gone. */
    private val focusedAt: (AccessibilityNodeInfo) -> FocusedField?,
) {
    private var followed: Pair<AccessibilityNodeInfo, EditableField>? = null

    fun follow(attempt: InsertionAttempt, node: AccessibilityNodeInfo, field: EditableField) {
        lastState.value = attempt
        followed = node to field
    }

    /** The text of some field changed. */
    fun onTextChanged() {
        val (node, field) = followed ?: return
        val attempt = lastState.value ?: return
        val focused = focusedAt(node)
        if (focused?.secret == true) return forget()
        val text = if (focused == null) null else field.read()?.text
        val next = attempt.follow(focused, text, System.currentTimeMillis())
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
