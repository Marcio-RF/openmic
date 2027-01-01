package io.github.marciorf.openmic.core

import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/** The documents of the app in memory, on a disk that can be full. */
class Documents : StoragePort {
    val stored = ConcurrentHashMap<String, JsonElement>()

    @Volatile
    var isFull = false

    override suspend fun read(name: String) = stored[name] ?: JsonNull

    override suspend fun write(name: String, document: JsonElement) {
        if (isFull) throw IOException("no space for Olá")
        stored[name] = document
    }
}

/** 2026-01-02 03:04:05 UTC. */
const val NOW = 1_767_323_045_000

/** Runs the [test] with the core that goes in the app, on a phone in Portuguese and without a network, unless [send] answers. */
fun withRealCore(
    documents: Documents,
    limit: Duration = 10.seconds,
    send: (HttpRequest) -> HttpResult = { HttpResult.NetworkError },
    test: suspend CoroutineScope.(Core) -> Unit,
) = runBlocking {
    val http = object : HttpPort {
        override suspend fun send(request: HttpRequest) = send(request)
    }
    Core.load(coreBundle, Ports(http, documents, { NOW }, { "pt-BR" })).use { core ->
        withTimeout(limit) { coroutineScope { test(core) } }
    }
}
