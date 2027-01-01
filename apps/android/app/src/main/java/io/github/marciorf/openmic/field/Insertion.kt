package io.github.marciorf.openmic.field

import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.delay

/** The ways to put a text in a field, in the order they are tried. */
enum class InsertionPath { AT_CURSOR, REPLACE_TEXT, PASTE }

/** The text of a field, and its selection as Android gives it: -1 when the field does not tell, and in any order. */
data class FieldText(val text: String, val selectionStart: Int = -1, val selectionEnd: Int = -1) {
    /**
     * Whether the field may have more text than it gives. Then the cursor, which
     * counts in all of it, can be beyond the [text].
     */
    val mayBeCut: Boolean get() = maxOf(selectionStart, selectionEnd) > text.length || text.isAsLongAsACutOne()

    /** Without the text, which must not end up in a log. */
    override fun toString() = "FieldText(selectionStart=$selectionStart, selectionEnd=$selectionEnd)"
}

/**
 * From here on, in bytes of UTF-8, a text may be cut. Chromium gives the first
 * 10,000 of the value of a field, without the character that does not fit, which
 * has up to 4: `kMaxStringAttributeLength` in `ax_object.cc`, of
 * https://github.com/chromium/chromium/tree/main/third_party/blink/renderer/modules/accessibility.
 * A `TextView` gives more, its first 100,000 characters: `PARCEL_SAFE_TEXT_LENGTH`
 * in `TextUtils.java`, of Android.
 */
private const val MAY_BE_CUT_FROM = 9_997

private fun String.isAsLongAsACutOne() = encodeToByteArray().size >= MAY_BE_CUT_FROM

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
    /** What the field showed before. Null when it cannot be read. */
    val textBefore: String? = null,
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

        /** The field accepted it, but neither its text nor its cursor shows whether the text went in. */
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
    // What a field did not give would be lost.
    val replacement = before?.takeUnless { it.mayBeCut }?.with(text)
    val tries = mutableListOf<Insertion.Try>()
    for (path in InsertionPath.entries) {
        if (field.secret()) return null
        val accepted = when (path) {
            InsertionPath.AT_CURSOR -> field.insertAtCursor(text)
            // Without all the text that is there, replacing it would erase it.
            InsertionPath.REPLACE_TEXT -> replacement != null && field.replaceText(replacement.text, replacement.selectionEnd)
            InsertionPath.PASTE -> field.paste(text)
        }
        val result = when {
            accepted -> confirm(text, before, replacement?.text, field) ?: return null
            else -> Insertion.Result.REFUSED
        }
        tries += Insertion.Try(path, result)
        // The field did not take it, so the next way cannot repeat it.
        if (result != Insertion.Result.REFUSED && result != Insertion.Result.NO_EFFECT) break
    }
    if (field.secret()) return null
    return Insertion(tries, field.read()?.text, before?.text)
}

/** Reads the field until the text shows up in it, because an app can take a moment to apply a change. Null when the field became secret. */
private suspend fun confirm(text: String, before: FieldText?, expected: String?, field: EditableField): Insertion.Result? {
    var after: FieldText? = null
    repeat(READS) {
        if (field.secret()) return null
        after = field.read()
        after?.let { if (it.text == expected || it.text.count(text) > before?.text.orEmpty().count(text) || it.cursorIsAfter(text, before)) return Insertion.Result.WORKED }
        delay(READ_INTERVAL)
    }
    return when {
        before == null && after == null -> Insertion.Result.UNREADABLE
        // What changed may be in the part that the field does not give.
        before?.text != after?.text || before?.mayBeCut == true -> Insertion.Result.UNCONFIRMED
        else -> Insertion.Result.NO_EFFECT
    }
}

/**
 * Whether the cursor shows that [inserted] went in since [before], in a field that
 * does not give all its text. When it only shows that a selection ended, it does not count.
 */
private fun FieldText.cursorIsAfter(inserted: String, before: FieldText?): Boolean {
    if (before == null || !(before.mayBeCut || text.isAsLongAsACutOne())) return false
    val start = minOf(before.selectionStart, before.selectionEnd)
    val cursor = start + inserted.length
    return start >= 0 && cursor != maxOf(before.selectionStart, before.selectionEnd) && selectionStart == cursor && selectionEnd == cursor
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
