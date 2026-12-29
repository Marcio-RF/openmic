package io.github.marciorf.openmic.core

import java.util.Locale
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import org.junit.Assert.assertEquals
import org.junit.Test

class SystemAdapterTest {
    private val examples = wire("system-language.json")

    @Test
    fun `the core gets the tag of the language of the system`() {
        assertEquals(examples["known"], languageInTheCore(Locale.forLanguageTag("pt-BR")))
    }

    @Test
    fun `without a language that is known, the core gets an empty text`() {
        for (locale in listOf(null, Locale.ROOT, Locale.forLanguageTag("und-BR"))) {
            assertEquals("$locale", examples["unknown"], languageInTheCore(locale))
        }
    }

    private fun languageInTheCore(locale: Locale?): JsonElement = runBlocking {
        val noHttp = object : HttpPort {
            override suspend fun send(request: HttpRequest) = HttpResult.NetworkError
        }
        val noStorage = object : StoragePort {
            override suspend fun read(name: String) = JsonNull

            override suspend fun write(name: String, document: JsonElement) = Unit
        }
        val bundle = "var OpenMicCore = { createCore: ({ system }) => ({ language: () => system.language() }) };"
        Core.load(bundle, Ports(noHttp, noStorage, { 0 }, SystemAdapter { locale })).use { it.call("language") }
    }
}
