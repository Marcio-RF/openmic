package io.github.marciorf.openmic.field

/** Where the next letter would go, as far as Android tells. */
data class InputFocus(
    /** Equal only to that of the same view, or of the same element of a web page. */
    val node: Any,
    /** False when it is only the page that has the field inside it. */
    val isField: Boolean,
    /** Which one it is of all the inputs that the apps started. Null when it is not known. */
    val input: Int?,
) {
    /**
     * Whether the user never left the [origin]. When that cannot be known, the
     * answer is no, and the text goes to the clipboard: there it is not lost,
     * and in another field it would be in the wrong place.
     *
     * A page that does not show its fields is the same node in all of them, but
     * another field starts another input. A page that makes its field anew ends
     * here as if the user had left, because nothing tells the two apart.
     */
    fun isStillIn(origin: InputFocus): Boolean =
        node == origin.node && ((isField && origin.isField) || (input != null && input == origin.input))
}
