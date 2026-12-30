package io.github.marciorf.openmic.groqkey

/**
 * The Chave Groq of the user. Not a data class nor serializable, so that it
 * does not end up in a message or in a document by accident.
 */
class GroqKey private constructor(private val text: String) {
    /** All that the interface gets to know about a saved key. */
    val last4 get() = text.takeLast(4)

    /** Only for the HTTP adapter, in requests to Groq. */
    val authorization get() = "Bearer $text"

    /** Only for the vault. */
    internal fun toBytes() = text.toByteArray()

    /** Hides the key in a text that came from outside. */
    fun redact(text: String) = text.replace(this.text, "[key]")

    override fun toString() = "GroqKey(hidden)"

    companion object {
        private val LENGTH = 20..512
        private val VISIBLE_ASCII = '!'..'~'

        /**
         * Takes what the user pasted. It only refuses what cannot be a key: too
         * short for its last 4 characters to be shown, too long, or not fit for a
         * header. Whether it works is for Groq to say.
         */
        fun parse(text: String): GroqKey? =
            text.trim().takeIf { it.length in LENGTH && it.all(VISIBLE_ASCII::contains) }?.let(::GroqKey)
    }
}
