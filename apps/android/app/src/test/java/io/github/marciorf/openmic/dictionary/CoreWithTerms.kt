package io.github.marciorf.openmic.dictionary

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.HttpPort
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.StoragePort
import io.github.marciorf.openmic.core.coreBundle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The real core, over documents in memory, as the settings of the Dicionário call it. */
internal class CoreWithTerms(private val core: Core, val storage: Documents, scope: CoroutineScope) {
    /** The operations that were asked for. */
    val calls = mutableListOf<String>()

    /** Holds the answers of an operation, which the core has already given, until it completes. */
    val held = mutableMapOf<String, CompletableDeferred<Unit>>()
    val log = mutableListOf<String>()

    val call: CallCore = { operation, input ->
        calls += operation
        // Taken now: a later call may be held by another one.
        val until = held[operation]
        val answer = core.call(operation, input)
        until?.await()
        answer
    }
    val list = TermList(scope, call, log::add)
    val files = DictionaryFiles(scope, call, list, log::add)

    val terms get() = (list.state.value.stored as? StoredTerms.Read)?.terms
    val spellings get() = terms?.map { it.spelling }

    suspend fun ready() = apply { list.state.first { it.stored != StoredTerms.Loading && !it.busy } }

    suspend fun add(spelling: String, vararg heardForms: String) {
        list.write(Draft(spelling, heardForms.joinToString("\n")))
        list.save().join()
    }

    class Documents : StoragePort {
        val written = mutableMapOf<String, JsonElement>()
        var isFull = false

        override suspend fun read(name: String): JsonElement = written[name] ?: JsonNull

        override suspend fun write(name: String, document: JsonElement) {
            check(!isFull) { "Kaelith does not fit" }
            written[name] = document
        }
    }

    companion object {
        /** Of a Dicionário that cannot be read. */
        val DAMAGED = JsonObject(mapOf("version" to JsonPrimitive(1), "data" to JsonPrimitive("damaged")))

        fun test(stored: JsonElement? = null, body: suspend CoreWithTerms.(CoroutineScope) -> Unit) = runBlocking {
            withTimeout(60_000) {
                val storage = Documents()
                if (stored != null) storage.written["dictionary"] = stored
                val http = object : HttpPort {
                    override suspend fun send(request: HttpRequest) = HttpResult.NetworkError
                }
                Core.load(coreBundle, Ports(http, storage, { 7 }, { "pt-BR" })).use { core ->
                    CoreWithTerms(core, storage, this).ready().body(this)
                }
            }
        }
    }
}
