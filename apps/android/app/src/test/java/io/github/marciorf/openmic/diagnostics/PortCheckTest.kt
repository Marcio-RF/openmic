package io.github.marciorf.openmic.diagnostics

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.DocumentFolder
import io.github.marciorf.openmic.core.HttpPort
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.coreBundle
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PortCheckTest {
    @get:Rule
    val documents = TemporaryFolder()

    @Test
    fun `the app reads the answer of the core, and the count goes on after it starts again`() = runBlocking {
        check(HttpResult.Timeout)

        assertEquals(
            PortCheck(PortCheck.Http("response", 200), PortCheck.Document(runs = 2, lastRunAt = NOW), NOW),
            check(HttpResult.Response(200, emptyMap(), "")),
        )
    }

    private suspend fun check(response: HttpResult): PortCheck {
        val http = object : HttpPort {
            override suspend fun send(request: HttpRequest) = response
        }
        return Core.load(coreBundle, Ports(http, DocumentFolder(documents.root), { NOW }, { "" })).use {
            Json.decodeFromJsonElement(it.call("checkPorts"))
        }
    }

    private companion object {
        const val NOW = 1_767_323_045_000
    }
}
