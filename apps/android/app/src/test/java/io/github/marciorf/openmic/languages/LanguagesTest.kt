package io.github.marciorf.openmic.languages

import io.github.marciorf.openmic.core.Documents
import io.github.marciorf.openmic.core.coreJson
import io.github.marciorf.openmic.core.withRealCore
import java.util.Locale
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Test

class LanguagesTest {
    @Test
    fun `the core says which languages there are, and which are verified`() = withRealCore(Documents()) { core ->
        val known = coreJson.decodeFromJsonElement<KnownLanguages>(core.call("languages"))

        assertEquals(100, known.all.size)
        assertEquals(listOf("pt", "en"), known.verified)
        assertEquals(known.all, known.all.filter { it.length in 2..3 })
    }

    @Test
    fun `a language goes up one place, and the main one stays`() {
        val languages = listOf("pt", "en", "fr")

        assertEquals(listOf("pt", "fr", "en"), languages.movedUp("fr"))
        assertEquals(listOf("en", "pt", "fr"), languages.movedUp("en"))
        assertEquals(languages, languages.movedUp("pt"))
        assertEquals(languages, languages.movedUp("de"))
    }

    @Test
    fun `a new language is the last, once`() {
        assertEquals(listOf("pt", "en"), listOf("pt").with("en"))
        assertEquals(listOf("pt", "en"), listOf("pt", "en").with("pt"))
        assertEquals(listOf("en"), listOf("pt", "en").without("pt"))
    }

    @Test
    fun `a language has its name in the language of the app, as on Windows`() {
        val names = mapOf(
            "pt" to ("Português" to "Portuguese"),
            "en" to ("Inglês" to "English"),
            "he" to ("Hebraico" to "Hebrew"),
            "id" to ("Indonésio" to "Indonesian"),
            "jw" to ("Javanês" to "Javanese"),
            "tl" to ("Filipino" to "Filipino"),
            "yue" to ("Cantonês" to "Cantonese"),
        )

        for ((code, name) in names) {
            assertEquals(name, languageName(code, PT) to languageName(code, Locale.ENGLISH))
        }
    }

    @Test
    fun `what can be added is in the order of its names, without what the user has`() {
        val known = KnownLanguages(all = listOf("ar", "de", "en", "pt", "zu", "cs"), verified = listOf("pt"))

        // Alemão, Árabe, Inglês, Tcheco, Zulu.
        assertEquals(listOf("de", "ar", "en", "cs", "zu"), known.toAdd(listOf("pt"), PT))
        // Arabic, Czech, English, German, Zulu.
        assertEquals(listOf("ar", "cs", "en", "de", "zu"), known.toAdd(listOf("pt"), Locale.ENGLISH))
    }

    private companion object {
        val PT: Locale = Locale.forLanguageTag("pt-BR")
    }
}
