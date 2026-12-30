package io.github.marciorf.openmic.field

import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.delay

/** The ways to put a text in a field, in the order they are tried. */
enum class InsertionPath { AT_CURSOR, REPLACE_TEXT, PASTE }

/** The text of a field, and its selection as Android gives it: -1 when the field does not tell, and in any order. */
data class FieldText(val text: String, val selectionStart: Int = -1, val selectionEnd: Int = -1) {
    /** Without the text, which must not end up in a log. */
    override fun toString() = "FieldText(selectionStart=$selectionStart, selectionEnd=$selectionEnd)"
}

/** The field in focus. Each way to write returns false when the field, or this version of Android, refuses it. */
interface EditableField {
    /** Whether the user is still in it. */
    fun inFocus(): Boolean

    /** Whether it is secret now. A field can become secret at any moment, as when the user moves inside a web page. */
    fun secret(): Boolean

    /** Null when the field does not let its text be read. */
    fun read(): FieldText?

    fun insertAtCursor(text: String): Boolean

    /** Puts [text] in the place of all the text of the field. */
    fun replaceText(text: String, cursor: Int): Boolean

    fun paste(text: String): Boolean
}

/** What came out of an insertion. */
data class Insertion(
    val tries: List<Try>,
    /** The text of the field afterwards. Null when it cannot be read. */
    val text: String?,
) {
    /**
     * Whether the text is in the field, as far as can be known. If not, it has
     * to go to the clipboard, or it could be lost. A field that never lets its
     * text be read counts, or each Ditado in it would end with a notice.
     */
    val wentIn: Boolean get() = tries.any { it.result == Result.WORKED || it.result == Result.UNREADABLE }

    data class Try(val path: InsertionPath, val result: Result)

    enum class Result {
        /** The text is in the field. */
        WORKED,

        REFUSED,

        /** The field accepted it, but its text did not change. */
        NO_EFFECT,

        /** The field accepted it, and never let its text be read. */
        UNREADABLE,

        /** The field accepted it, but reading it does not show whether the text went in. */
        UNCONFIRMED,
    }

    /** Without the text, which must not end up in a log. */
    override fun toString() = "Insertion(tries=$tries, textRead=${text != null})"
}

/**
 * Tries each [InsertionPath] until the text is in the field. Android does not
 * say whether a text went in, so reading the field decides it. When reading
 * does not decide, it stops: a missing text is better than a repeated one.
 *
 * Without any try if the user already left the field. Null when the field is or
 * becomes secret. Then it stops at once, and nothing of what was read is left.
 */
suspend fun insert(text: String, field: EditableField): Insertion? {
    if (!field.inFocus()) return Insertion(emptyList(), null)
    if (field.secret()) return null
    val before = field.read()
    val replacement = before?.with(text)
    val tries = mutableListOf<Insertion.Try>()
    for (path in InsertionPath.entries) {
        if (field.secret()) return null
        val accepted = when (path) {
            InsertionPath.AT_CURSOR -> field.insertAtCursor(text)
            // Without the text that is there, replacing it would erase it.
            InsertionPath.REPLACE_TEXT -> replacement != null && field.replaceText(replacement.text, replacement.selectionEnd)
            InsertionPath.PASTE -> field.paste(text)
        }
        val result = when {
            accepted -> confirm(text, before?.text, replacement?.text, field) ?: return null
            else -> Insertion.Result.REFUSED
        }
        tries += Insertion.Try(path, result)
        // The field did not take it, so the next way cannot repeat it.
        if (result != Insertion.Result.REFUSED && result != Insertion.Result.NO_EFFECT) break
    }
    if (field.secret()) return null
    return Insertion(tries, field.read()?.text)
}

/** Reads the field until the text shows up in it, because an app can take a moment to apply a change. Null when the field became secret. */
private suspend fun confirm(text: String, before: String?, expected: String?, field: EditableField): Insertion.Result? {
    var after: String? = null
    repeat(READS) {
        if (field.secret()) return null
        after = field.read()?.text
        after?.let { if (it == expected || it.count(text) > before.orEmpty().count(text)) return Insertion.Result.WORKED }
        delay(READ_INTERVAL)
    }
    return when (after) {
        // Also null before.
        before -> if (after == null) Insertion.Result.UNREADABLE else Insertion.Result.NO_EFFECT
        else -> Insertion.Result.UNCONFIRMED
    }
}

private const val READS = 20
private val READ_INTERVAL = 50.milliseconds

/** This text with [inserted] in the place of the selection, or at the end when there is none. */
private fun FieldText.with(inserted: String): FieldText {
    val known = selectionStart in 0..text.length && selectionEnd in 0..text.length
    val start = if (known) minOf(selectionStart, selectionEnd) else text.length
    val end = if (known) maxOf(selectionStart, selectionEnd) else text.length
    val cursor = start + inserted.length
    return FieldText(text.replaceRange(start, end, inserted), cursor, cursor)
}

/** How many times [part] appears, whatever kind of space or line break the app uses. */
private fun String.count(part: String): Int = plain().split(part.plain()).size - 1

private fun String.plain() = replace(SPACES, " ").trim()

private val SPACES = Regex("[\\s\u00a0\u200b\ufeff]+")
