package io.github.marciorf.openmic.observation

import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import io.github.marciorf.openmic.field.fieldText
import io.github.marciorf.openmic.field.toFocusedField
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The field of [node], through Accessibility. [ownApp] is the package of OpenMic. [hasFocus] and [editor] run in the
 * main thread. The text is read in another one, because a long one takes a
 * moment, and an app that does not answer takes seconds.
 */
class NodeObservation(
    node: AccessibilityNodeInfo,
    private val ownApp: String,
    private val hasFocus: () -> Boolean,
    /** What the app told the keyboard. Null before Android 13, or when there is none. */
    private val editor: () -> EditorInfo?,
) : ObservedField {
    /** Of its own, so that no other thread refreshes it meanwhile. */
    @Suppress("DEPRECATION") // The constructor only exists from Android 11 on.
    private val node = AccessibilityNodeInfo.obtain(node)

    override suspend fun look(): Look {
        if (!hasFocus()) return Look.Over(End.FOCUS_LEFT)
        val editor = editor()
        val inputType = editor?.inputType
        val imeOptions = editor?.imeOptions
        return withContext(Dispatchers.IO) {
            // What the field says of itself and its text come together, so a field that became secret is not read.
            if (node.refresh()) lookAt(node.toFocusedField(inputType, imeOptions), ownApp, node::fieldText) else Look.Over(End.FOCUS_LEFT)
        }
    }
}
