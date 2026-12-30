package io.github.marciorf.openmic.diagnostics

import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.field.Insertion

/** What the diagnostics screen shows about the last insertion of a Ditado. */
data class InsertionAttempt(
    /** The package of the app that has the field. */
    val app: String,
    /** Milliseconds since the Unix epoch. */
    val finishedAt: Long,
    val insertion: Insertion,
    /** How many times the text of the field changed after the insertion. */
    val changes: Int = 0,
    /** The last text read from the field. */
    val latestText: String? = insertion.text,
) {
    /**
     * This attempt after the field said that its text changed to [text]. Null
     * when the app has to stop following the field: [field] is null when it
     * lost the focus or is gone.
     */
    fun follow(field: FocusedField?, text: String?, now: Long): InsertionAttempt? = when {
        field == null || field.secret || now - finishedAt > FOLLOW_MS -> null
        text == null || text == latestText -> this
        else -> copy(changes = changes + 1, latestText = text)
    }

    /** For the log, which never gets the text of a field. */
    override fun toString(): String {
        val tries = insertion.tries.map { "${it.path}=${it.result}" }
        return "InsertionAttempt(app=$app, tries=$tries, textRead=${insertion.text != null})"
    }

    companion object {
        const val FOLLOW_MS = 30_000L
    }
}
