package io.github.marciorf.openmic.field

import android.text.InputType

/** What the Accessibility Service knows about the field in focus. */
data class FocusedField(
    /** The package of the app the field belongs to. */
    val app: String,
    /** The field said that it is a password. */
    val password: Boolean = false,
    /** The app marked the field as only for accessibility tools. */
    val sensitive: Boolean = false,
    /** False for a container, such as a web page that does not show the field inside it. */
    val editable: Boolean = true,
    /** The `android.text.InputType` that the field gives to Accessibility. */
    val inputType: Int = InputType.TYPE_NULL,
    /** The `InputType` that the app gave to the keyboard. Null before Android 13, or when there is none. */
    val editorInputType: Int? = null,
    /** The app asked the keyboard to learn nothing, as browsers do in incognito mode. False too when it is not known. */
    val noLearning: Boolean = false,
) {
    /** Whether there is enough to tell if it is secret. */
    val known: Boolean get() = editable || (editorInputType ?: InputType.TYPE_NULL) != InputType.TYPE_NULL

    /** The FAB does not show over it, and nothing reads it or writes in it. */
    val secret: Boolean get() = password || sensitive || isPassword(inputType) || editorInputType?.let(::isPassword) == true
}

/** As `TextView` decides it. The same variation means something else in another class. */
private fun isPassword(inputType: Int): Boolean =
    when (inputType and (InputType.TYPE_MASK_CLASS or InputType.TYPE_MASK_VARIATION)) {
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
        InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD,
        -> true
        else -> false
    }

/** What a field shows, without its hint: some apps give the hint as the text of an empty field. */
fun fieldText(text: String?, hint: String?, showingHint: Boolean, selectionStart: Int, selectionEnd: Int): FieldText? =
    when {
        showingHint -> FieldText("", 0, 0)
        text == null -> null
        text == hint -> FieldText("", 0, 0)
        else -> FieldText(text, selectionStart, selectionEnd)
    }
