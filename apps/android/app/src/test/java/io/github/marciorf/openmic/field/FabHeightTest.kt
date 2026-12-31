package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.HttpPort
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.StoragePort
import io.github.marciorf.openmic.core.coreBundle
import io.github.marciorf.openmic.core.settingsIn
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test

/** With the real core. */
class FabHeightTest {
    private val documents = ConcurrentHashMap<String, JsonElement>()
    private val logged = mutableListOf<String>()

    @Test
    fun `until the user drags the FAB there is no height`() = test { core ->
        val height = height(core)
        height.onSettings(settingsIn(core.call("settings")))

        assertEquals(null, height.current.value)
    }

    @Test
    fun `the height is there at once, and again after a restart, with the other settings as they were`() = test { core ->
        core.call("changeSettings", buildJsonObject { put("sounds", false) })
        val height = height(core)

        height.keep(200)
        height.keep(212)
        assertEquals(212, height.current.value)
        saved()

        val restarted = height(core)
        val settings = core.call("settings")
        restarted.onSettings(settingsIn(settings))
        assertEquals(212, restarted.current.value)
        assertEquals(buildJsonObject { put("sounds", false) }["sounds"], (settings as Map<*, *>)["sounds"])
    }

    @Test
    fun `settings that were read before the drag do not undo it`() = test { core ->
        val old = core.call("settings")
        val height = height(core)

        height.keep(212)
        height.onSettings(settingsIn(old))

        assertEquals(212, height.current.value)
    }

    @Test
    fun `a height that is not stored stays until the service ends, and the log says why`() = test {
        val height = FabHeight(this, logged::add) { throw IOException("the document has Olá") }

        height.keep(212)
        saved()

        assertEquals(212, height.current.value)
        assertEquals(listOf("The height of the FAB could not be stored: IOException"), logged)
    }

    private fun CoroutineScope.height(core: Core) = FabHeight(this, logged::add) { core.call("changeSettings", it) }

    private suspend fun CoroutineScope.saved() = this.coroutineContext.job.children.toList().joinAll()

    private fun test(block: suspend CoroutineScope.(Core) -> Unit) = runBlocking {
        val http = object : HttpPort {
            override suspend fun send(request: HttpRequest) = HttpResult.NetworkError
        }
        val storage = object : StoragePort {
            override suspend fun read(name: String) = documents[name] ?: JsonNull

            override suspend fun write(name: String, document: JsonElement) {
                documents[name] = document
            }
        }
        val core = Core.load(coreBundle, Ports(http, storage, { 1_767_323_045_000 }, { "pt-BR" }))
        try {
            withTimeout(10_000) { coroutineScope { block(core) } }
        } finally {
            core.close()
        }
    }
}
