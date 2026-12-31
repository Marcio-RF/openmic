package io.github.marciorf.openmic.field

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.HttpPort
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.Settings
import io.github.marciorf.openmic.core.StoragePort
import io.github.marciorf.openmic.core.coreBundle
import io.github.marciorf.openmic.core.settingsIn
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test

/** With the real core, except for what does not come from it. */
@OptIn(ExperimentalCoroutinesApi::class)
class FabHeightTest {
    private val documents = ConcurrentHashMap<String, JsonElement>()
    private val logged = mutableListOf<String>()

    @Test
    fun `a height that was not read is not one of a FAB that was never dragged`() = test { core ->
        val height = height(core)
        assertEquals(RestingHeight.NotRead, height.current.value)

        height.onSettings(settingsIn(core.call("settings")))

        assertEquals(RestingHeight.Default, height.current.value)
    }

    @Test
    fun `the height is there at once, and again after a restart, with the other settings as they were`() = test { core ->
        core.call("changeSettings", buildJsonObject { put("sounds", false) })
        val height = height(core)

        height.keep(200)
        height.keep(212)
        assertEquals(RestingHeight.Dragged(212), height.current.value)
        saved()

        val restarted = height(core)
        val settings = core.call("settings")
        restarted.onSettings(settingsIn(settings))
        assertEquals(RestingHeight.Dragged(212), restarted.current.value)
        assertEquals(buildJsonObject { put("sounds", false) }["sounds"], (settings as Map<*, *>)["sounds"])
    }

    @Test
    fun `settings that were read before the drag do not undo it`() = test { core ->
        val old = core.call("settings")
        val height = height(core)

        height.keep(212)
        height.onSettings(settingsIn(old))

        assertEquals(RestingHeight.Dragged(212), height.current.value)
    }

    @Test
    fun `a height that is not stored stays until the service ends, and the log says why`() = test {
        val height = FabHeight(this, logged::add) { throw IOException("the document has Olá") }

        height.keep(212)
        saved()

        assertEquals(RestingHeight.Dragged(212), height.current.value)
        assertEquals(listOf("The height of the FAB could not be stored: IOException"), logged)
    }

    @Test
    fun `if the settings cannot be read, the height is the default, and a drag still counts`() = runTest {
        val height = FabHeight(backgroundScope, logged::add) {}
        height.onReadFailed()
        assertEquals(RestingHeight.Default, height.current.value)

        height.keep(212)
        height.onReadFailed()

        assertEquals(RestingHeight.Dragged(212), height.current.value)
    }

    @Test
    fun `a read that does not end holds the FAB for 15 s, and what comes later still counts`() = runTest {
        val height = FabHeight(backgroundScope, logged::add) {}

        advanceTimeBy(14_999)
        assertEquals(RestingHeight.NotRead, height.current.value)
        advanceTimeBy(2)
        assertEquals(RestingHeight.Default, height.current.value)
        assertEquals(listOf("The settings take too long to be read, and the FAB shows at its default height"), logged)

        height.onSettings(DRAGGED)
        assertEquals(RestingHeight.Dragged(212), height.current.value)
    }

    @Test
    fun `the limit of time does nothing to a height that is known`() = runTest {
        val read = FabHeight(backgroundScope, logged::add) {}
        val dragged = FabHeight(backgroundScope, logged::add) {}
        read.onSettings(DRAGGED)
        dragged.keep(212)

        advanceTimeBy(60_000)

        assertEquals(RestingHeight.Dragged(212), read.current.value)
        assertEquals(RestingHeight.Dragged(212), dragged.current.value)
        assertEquals(emptyList<String>(), logged)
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

    private companion object {
        val DRAGGED = Settings(sounds = true, Settings.Android(fabHeight = 212))
    }
}
