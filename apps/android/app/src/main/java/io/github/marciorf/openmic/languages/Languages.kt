package io.github.marciorf.openmic.languages

import java.text.Collator
import java.util.Locale
import kotlinx.serialization.Serializable

/** The operation `languages` of [io.github.marciorf.openmic.core.Core]: Whisper codes. */
@Serializable
data class KnownLanguages(
    /** All that the user can declare. */
    val all: List<String>,
    /** The ones that the project tested. */
    val verified: List<String>,
)

/** The order is that of the preference: the first is the Idioma principal. */
fun List<String>.movedUp(language: String): List<String> {
    val index = indexOf(language)
    return if (index < 1) this else (this - language).toMutableList().apply { add(index - 1, language) }
}

fun List<String>.with(language: String): List<String> = if (language in this) this else this + language

fun List<String>.without(language: String): List<String> = this - language

/** The codes of Whisper that Android knows by another one. */
private val TAGS = mapOf("jw" to "jv", "tl" to "fil")

/** The name of a Whisper code, to show alone. */
fun languageName(language: String, shownIn: Locale): String =
    Locale.forLanguageTag(TAGS[language] ?: language).getDisplayLanguage(shownIn)
        .replaceFirstChar { it.titlecase(shownIn) }

/** What the user can still add, in the order of the names. */
fun KnownLanguages.toAdd(languages: List<String>, shownIn: Locale): List<String> =
    (all - languages.toSet()).sortedWith(compareBy(Collator.getInstance(shownIn)) { languageName(it, shownIn) })
