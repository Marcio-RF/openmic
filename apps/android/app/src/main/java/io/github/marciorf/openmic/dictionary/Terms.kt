package io.github.marciorf.openmic.dictionary

import java.text.Collator
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/** Calls an operation of the core, and throws if it rejects. */
typealias CallCore = suspend (operation: String, input: JsonElement) -> JsonElement

/** `Term` in `packages/core/src/dictionary.ts`, with what the settings show. */
@Serializable
data class Term(val spelling: String, val heardForms: List<String>, val origin: Origin) {
    @Serializable
    enum class Origin {
        @SerialName("manual")
        MANUAL,

        @SerialName("learned")
        LEARNED,
    }
}

/** Why a Termo does not go in. The `spelling` is that of the Termo in the way. */
@Serializable
sealed interface TermRefusal : TermProblem {
    @Serializable
    @SerialName("no-spelling")
    data object NoSpelling : TermRefusal

    @Serializable
    @SerialName("repeated-spelling")
    data class RepeatedSpelling(val spelling: String) : TermRefusal

    @Serializable
    @SerialName("spelling-is-heard-form")
    data class SpellingIsHeardForm(val spelling: String) : TermRefusal

    @Serializable
    @SerialName("common-word")
    data class CommonWord(val heardForm: String) : TermRefusal

    @Serializable
    @SerialName("heard-form-taken")
    data class HeardFormTaken(val heardForm: String, val spelling: String) : TermRefusal

    @Serializable
    @SerialName("not-found")
    data object NotFound : TermRefusal
}

@Serializable
internal sealed interface TermChange {
    /** All the Termos, already stored. */
    @Serializable
    @SerialName("stored")
    data class Stored(val terms: List<Term>) : TermChange

    /** Nothing changed. */
    @Serializable
    @SerialName("refused")
    data class Refused(val refusal: TermRefusal) : TermChange
}

/** The answers have more than the app uses. */
internal val coreJson = Json { ignoreUnknownKeys = true }

/**
 * For the screen: the Dicionário has no limit for a text, but one of 8 million
 * characters, drawn whole, froze the section each time that it opened.
 */
fun String.toShow(): String {
    if (length <= MOST_SHOWN) return this
    // Some characters have two halves.
    val end = if (this[MOST_SHOWN - 1].isHighSurrogate()) MOST_SHOWN - 1 else MOST_SHOWN
    return substring(0, end) + "…"
}

private const val MOST_SHOWN = 1_000

/** An import may bring hundreds, which would hide what this device learned. */
private const val MOST_LEARNED = 10

/** The last ones, with the newest first. The stored order is that of arrival. */
fun List<Term>.recentlyLearned(): List<Term> =
    asReversed().asSequence().filter { it.origin == Term.Origin.LEARNED }.take(MOST_LEARNED).toList()

/** In the alphabetical order of a language. */
fun List<Term>.inOrderOf(locale: Locale): List<Term> {
    val collator = Collator.getInstance(locale)
    // The keys once, and not in each comparison: there may be thousands.
    return map { it to collator.getCollationKey(it.spelling) }.sortedBy { it.second }.map { it.first }
}
