package io.github.marciorf.openmic.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The life of one core that serves many calls, with a small bundle in place of the real one. */
class CoreTest {
    @Test
    fun `a call that waits for the network does not hold the others`() = test {
        val sent = CompletableDeferred<Unit>()
        val response = CompletableDeferred<HttpResult>()
        val http = http {
            sent.complete(Unit)
            response.await()
        }
        load("{ slow: () => http.send($REQUEST).then((r) => r.type), fast: (x) => x + 1 }", http).use { core ->
            val slow = async { core.call("slow") }
            sent.await()

            assertEquals(JsonPrimitive(2), core.call("fast", JsonPrimitive(1)))

            response.complete(HttpResult.Timeout)
            assertEquals(JsonPrimitive("timeout"), slow.await())
        }
    }

    @Test
    fun `work that a call leaves in the background does not hold its answer`() = test {
        val http = http { awaitCancellation() }
        load("{ start: () => { http.send($REQUEST); return 'started'; } }", http).use { core ->
            assertEquals(JsonPrimitive("started"), core.call("start"))
        }
    }

    @Test
    fun `work that a call leaves in the background ends after the answer, without another call`() = test {
        val response = CompletableDeferred<HttpResult>()
        val written = CompletableDeferred<JsonElement>()
        val storage = object : StoragePort by NoStorage {
            override suspend fun write(name: String, document: JsonElement) {
                written.complete(document)
            }
        }
        val start = "{ start: () => { http.send($REQUEST).then((r) => storage.write('late', r.type)); return 'started'; } }"
        load(start, http { response.await() }, storage).use { core ->
            assertEquals(JsonPrimitive("started"), core.call("start"))

            response.complete(HttpResult.Timeout)
            assertEquals(JsonPrimitive("timeout"), written.await())
        }
    }

    @Test
    fun `the state of the core stays from one call to the next`() = test {
        load("(() => { let count = 0; return { next: () => ++count }; })()").use { core ->
            core.call("next")
            assertEquals(JsonPrimitive(2), core.call("next"))
        }
    }

    @Test
    fun `a port that throws rejects in the core, which goes on`() = test {
        val http = http { error("no vault") }
        load("{ send: () => http.send($REQUEST), caught: () => http.send($REQUEST).catch(() => 'caught') }", http)
            .use { core ->
                val error = runCatching { core.call("send") }.exceptionOrNull()
                assertTrue("$error", error is CoreException && "no vault" in error.message!!)
                assertEquals(JsonPrimitive("caught"), core.call("caught"))
            }
    }

    @Test
    fun `an operation that does not exist is an error of that call`() = test {
        load("{}").use { core ->
            assertEquals("TypeError", (runCatching { core.call("other") }.exceptionOrNull() as CoreException).name)
        }
    }

    @Test
    fun `a call that throws something that is not an Error fails alone, and the others go on`() = test {
        val sent = CompletableDeferred<Unit>()
        val response = CompletableDeferred<HttpResult>()
        val http = http {
            sent.complete(Unit)
            response.await()
        }
        val operations = "{ slow: () => http.send($REQUEST).then((r) => r.type), nothing: () => { throw null; }, " +
            "text: () => { throw 'lost'; }, object: () => { throw { name: 7 }; }, bare: () => { throw Object.create(null); } }"
        load(operations, http).use { core ->
            supervisorScope {
                val slow = async { core.call("slow") }
                sent.await()

                assertEquals(
                    listOf("Error: null", "Error: lost", "7: [object Object]", "Error: unknown"),
                    listOf("nothing", "text", "object", "bare").map {
                        (runCatching { core.call(it) }.exceptionOrNull() as CoreException).message
                    },
                )

                response.complete(HttpResult.Timeout)
                assertEquals(JsonPrimitive("timeout"), slow.await())
            }
        }
    }

    @Test
    fun `after a rejection that nothing handles, the core serves the next calls with its state`() = test {
        val sent = CompletableDeferred<Unit>()
        val http = http {
            sent.complete(Unit)
            awaitCancellation()
        }
        val operations = "(() => { let count = 0; return { wait: () => http.send($REQUEST), " +
            "break: () => { Promise.reject(new Error('lost')); return new Promise(() => {}); }, " +
            "next: () => ++count }; })()"
        load(operations, http).use { core ->
            core.call("next")
            supervisorScope {
                val waiting = async { core.call("wait") }
                // A call that comes after the rejection is not in progress, and would wait forever.
                sent.await()
                val error = runCatching { core.call("break") }.exceptionOrNull()
                assertTrue("$error", error is CoreException && "lost" in error.message!!)
                assertTrue(runCatching { waiting.await() }.exceptionOrNull() is CoreException)
            }
            assertEquals(JsonPrimitive(2), core.call("next"))
        }
    }

    @Test
    fun `closing the core cancels the calls in progress and refuses new ones`() = test {
        val sent = CompletableDeferred<Unit>()
        val http = http {
            sent.complete(Unit)
            awaitCancellation()
        }
        val core = load("{ slow: () => http.send($REQUEST) }", http)
        supervisorScope {
            val slow = async { core.call("slow") }
            sent.await()
            core.close()
            assertTrue(runCatching { slow.await() }.exceptionOrNull() is CancellationException)
            assertTrue(runCatching { core.call("slow") }.exceptionOrNull() is CancellationException)
        }
    }

    @Test
    fun `a call can be cancelled while the core works on it, and only that one`() = test {
        val sent = CompletableDeferred<Unit>()
        val response = CompletableDeferred<HttpResult>()
        val http = http {
            sent.complete(Unit)
            response.await()
        }
        val operations = "{ slow: async (_, cancellation) => { const before = cancellation.cancelled; " +
            "await http.send($REQUEST); return [before, cancellation.cancelled]; }, " +
            "other: (_, cancellation) => cancellation.cancelled }"
        load(operations, http).use { core ->
            var cancelled = false
            val slow = async { core.call("slow", isCancelled = { cancelled }) }
            sent.await()
            cancelled = true

            assertEquals(JsonPrimitive(false), core.call("other"))
            response.complete(HttpResult.Timeout)
            assertEquals(JsonArray(listOf(JsonPrimitive(false), JsonPrimitive(true))), slow.await())
        }
    }

    @Test
    fun `for the core, a call that nobody waits for anymore is cancelled`() = test {
        val sent = CompletableDeferred<Unit>()
        val response = CompletableDeferred<HttpResult>()
        val written = CompletableDeferred<JsonElement>()
        val http = http {
            sent.complete(Unit)
            response.await()
        }
        val storage = object : StoragePort by NoStorage {
            override suspend fun write(name: String, document: JsonElement) {
                written.complete(document)
            }
        }
        val slow = "{ slow: async (_, cancellation) => { await http.send($REQUEST); " +
            "await storage.write('cancelled', cancellation.cancelled); } }"
        load(slow, http, storage).use { core ->
            val call = async { core.call("slow") }
            sent.await()
            call.cancelAndJoin()

            response.complete(HttpResult.Timeout)
            assertEquals(JsonPrimitive(true), written.await())
        }
    }

    @Test
    fun `a bundle that does not load is an error`() {
        assertThrows(Exception::class.java) { test { Core.load("not javascript", ports(http { HttpResult.Timeout })) } }
    }

    private fun test(block: suspend CoroutineScope.() -> Unit) = runBlocking {
        withTimeout(10_000) { block() }
    }

    private suspend fun load(
        operations: String,
        http: HttpPort = http { HttpResult.Timeout },
        storage: StoragePort = NoStorage,
    ) = Core.load(
        "var OpenMicCore = { createCore: ({ http, storage, clock, system }) => ($operations), checkPorts: () => {} };",
        ports(http, storage),
    )

    private fun ports(http: HttpPort, storage: StoragePort = NoStorage) = Ports(http, storage, { 0 }, { "" })

    private fun http(send: suspend (HttpRequest) -> HttpResult) = object : HttpPort {
        override suspend fun send(request: HttpRequest) = send(request)
    }

    private companion object {
        const val REQUEST = "{ method: 'GET', url: 'https://example.test/', timeoutMs: 1000 }"
    }
}

/** A storage without documents, which forgets what is written. */
internal object NoStorage : StoragePort {
    override suspend fun read(name: String): JsonElement = JsonNull

    override suspend fun write(name: String, document: JsonElement) = Unit
}
