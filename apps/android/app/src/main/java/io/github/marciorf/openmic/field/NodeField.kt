package io.github.marciorf.openmic.field

import android.accessibilityservice.InputMethod
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.inputmethod.EditorInfo
import androidx.annotation.RequiresApi

/** The field in focus, through Accessibility. [connection] exists only from Android 13 on. */
class NodeField(
    private val node: AccessibilityNodeInfo,
    private val clipboard: TextClipboard,
    private val hasFocus: () -> Boolean,
    private val editorInputType: () -> Int?,
    private val connection: () -> InputMethod.AccessibilityInputConnection?,
) : EditableField {
    override fun secret(): Boolean {
        // When it fails, the node keeps what it knew.
        node.refresh()
        return node.toFocusedField(editorInputType()).secret
    }

    override fun read(): FieldText? {
        return if (node.refresh()) node.fieldText() else null
    }

    override fun insertAtCursor(text: String): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && inFocus() && commit(text)

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun commit(text: String): Boolean {
        val connection = connection() ?: return false
        connection.commitText(text, 1, null)
        return true
    }

    override fun replaceText(text: String, cursor: Int): Boolean {
        // Some fields of web pages offer this action and are not text fields.
        if (!inFocus() || !node.isEditable) return false
        val arguments = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        if (!node.performAction(AccessibilityAction.ACTION_SET_TEXT.id, arguments)) return false
        val selection = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor)
        }
        node.performAction(AccessibilityAction.ACTION_SET_SELECTION.id, selection)
        return true
    }

    override fun paste(text: String): Boolean {
        if (!inFocus()) return false
        clipboard.put(text)
        return node.performAction(AccessibilityAction.ACTION_PASTE.id)
    }

    /** The text must not go to a field that the user already left. */
    override fun inFocus(): Boolean = node.refresh() && hasFocus()
}

/** What the field showed when this node was made or refreshed. */
fun AccessibilityNodeInfo.fieldText(): FieldText? =
    fieldText(text?.toString(), hintText?.toString(), isShowingHintText, textSelectionStart, textSelectionEnd)

/** [editorInputType] and [editorImeOptions] are what the app told the keyboard about this field, when Android tells it. */
fun AccessibilityNodeInfo.toFocusedField(editorInputType: Int?, editorImeOptions: Int? = null) = FocusedField(
    app = packageName?.toString().orEmpty(),
    password = isPassword,
    sensitive = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isAccessibilityDataSensitive,
    editable = isEditable,
    inputType = inputType,
    editorInputType = editorInputType,
    noLearning = (editorImeOptions ?: 0) and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0,
)

fun AccessibilityNodeInfo.isFocusedField(): Boolean = isFocused && isEditable

/** Searches level by level, and gives up on a page so big that the search would block the service. */
fun AccessibilityNodeInfo.focusedFieldInside(): AccessibilityNodeInfo? {
    val nodes = ArrayDeque(listOf(this))
    repeat(SEARCH_LIMIT) {
        val node = nodes.removeFirstOrNull() ?: return null
        if (node.isFocusedField()) return node
        for (index in 0 until node.childCount) node.getChild(index)?.let(nodes::add)
    }
    return null
}

private const val SEARCH_LIMIT = 500
