package io.github.marciorf.openmic.field

import android.accessibilityservice.InputMethod
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.annotation.RequiresApi

/** The field in focus, through Accessibility. [connection] exists only from Android 13 on. */
class NodeField(
    private val node: AccessibilityNodeInfo,
    private val clipboard: ClipboardManager,
    private val inFocus: () -> Boolean,
    private val editorInputType: () -> Int?,
    private val connection: () -> InputMethod.AccessibilityInputConnection?,
) : EditableField {
    override fun secret(): Boolean {
        // When it fails, the node keeps what it knew.
        node.refresh()
        return node.toFocusedField(editorInputType()).secret
    }

    override fun read(): FieldText? {
        if (!node.refresh()) return null
        return fieldText(
            node.text?.toString(),
            node.hintText?.toString(),
            node.isShowingHintText,
            node.textSelectionStart,
            node.textSelectionEnd,
        )
    }

    override fun insertAtCursor(text: String): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && focused() && commit(text)

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun commit(text: String): Boolean {
        val connection = connection() ?: return false
        connection.commitText(text, 1, null)
        return true
    }

    override fun replaceText(text: String, cursor: Int): Boolean {
        // Some fields of web pages offer this action and are not text fields.
        if (!focused() || !node.isEditable) return false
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
        if (!focused()) return false
        val clip = ClipData.newPlainText(null, text)
        // The value of ClipDescription.EXTRA_IS_SENSITIVE, which is older than the constant.
        clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
        clipboard.setPrimaryClip(clip)
        return node.performAction(AccessibilityAction.ACTION_PASTE.id)
    }

    /** The text must not go to a field that the user already left. */
    private fun focused(): Boolean = node.refresh() && inFocus()
}

/** [editorInputType] is what the app told the keyboard about this field, when Android tells it. */
fun AccessibilityNodeInfo.toFocusedField(editorInputType: Int?) = FocusedField(
    app = packageName?.toString().orEmpty(),
    password = isPassword,
    sensitive = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isAccessibilityDataSensitive,
    editable = isEditable,
    inputType = inputType,
    editorInputType = editorInputType,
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
