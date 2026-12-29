package io.github.marciorf.openmic.core

import java.util.Locale

/** The system port of the core. [locale] gives the first language of the system. */
class SystemAdapter(private val locale: () -> Locale?) : SystemPort {
    override suspend fun language(): String {
        // The tag of a locale without a language starts with "und".
        val known = locale()?.takeIf { it.language.isNotEmpty() }
        return known?.toLanguageTag().orEmpty()
    }
}
