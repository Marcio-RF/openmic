package io.github.marciorf.openmic.core

import java.io.IOException
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put

/**
 * `CoreCase` in `packages/core/test/expand-cases.ts`. The first four fields after
 * the description are the ports, and the core may not use one that is missing.
 */
@Serializable
data class CoreCase(
    val description: String,
    val documents: Map<String, JsonElement>? = null,
    val clock: String? = null,
    val systemLanguage: String? = null,
    val http: List<JsonObject>? = null,
    val call: Call,
    val expect: Observed,
) {
    @Serializable
    data class Call(val operation: String, val input: JsonElement)
}

@Serializable
data class Observed(
    /** What the call returned, or the name of the error it threw. */
    val result: JsonObject,
    val requests: List<JsonElement>,
    /** Only the documents the call wrote, in their final state. */
    val documents: Map<String, JsonElement>,
)

/** Runs a case in full with the rules of `packages/core/test/run-case.ts`. */
suspend fun runCase(bundle: String, case: CoreCase): Observed = withTimeout(10_000) {
    // The core may take the error of a missing port for a failure of the platform.
    val usedWithout = ConcurrentHashMap.newKeySet<String>()
    fun without(field: String): Nothing {
        usedWithout += field
        error("The core used a port without `$field` in the case")
    }

    // Without a clock, nobody sees the time that the responses take.
    val clock = FakeClock(case.clock ?: "1970-01-01T00:00:00.000Z")
    val http = FakeHttp(case.http.orEmpty(), clock)
    val storage = FakeStorage(case.documents.orEmpty())
    val ports = Ports(
        http = if (case.http != null) http else object : HttpPort {
            override suspend fun send(request: HttpRequest) = without("http")
        },
        storage = if (case.documents != null) storage else object : StoragePort {
            override suspend fun read(name: String) = without("documents")

            override suspend fun write(name: String, document: JsonElement) = without("documents")
        },
        clock = if (case.clock != null) clock else ClockPort { without("clock") },
        system = SystemPort { case.systemLanguage ?: without("systemLanguage") },
    )

    val result = Core.load(bundle, ports).use { core ->
        try {
            buildJsonObject { put("value", core.call(case.call.operation, case.call.input)) }
        } catch (error: CoreException) {
            // An error the case does not expect fails with its own message.
            if ("error" !in case.expect.result) throw error
            buildJsonObject { put("error", error.name) }
        }.also {
            // What the core does in the background is also observed.
            core.finish()
        }
    }

    check(usedWithout.isEmpty()) { "The core used ports without ${usedWithout.joinToString()} in the case" }
    check(http.unused == 0) { "${http.unused} scheduled HTTP responses not used" }
    check(http.unexpected.isEmpty()) { "No HTTP response scheduled for ${http.unexpected.joinToString()}" }
    Observed(result, http.requests.toList(), storage.written)
}

/** Answers requests with the scheduled results, in order, and records them. */
private class FakeHttp(scheduled: List<JsonObject>, private val clock: FakeClock) : HttpPort {
    val requests = ConcurrentLinkedQueue<JsonElement>()

    /** The core may take the error for a failure of the platform. */
    val unexpected = ConcurrentLinkedQueue<String>()
    private val scheduled = ConcurrentLinkedQueue(scheduled.map(::Scheduled))
    val unused get() = scheduled.size

    override suspend fun send(request: HttpRequest): HttpResult {
        requests += Json.encodeToJsonElement(request)
        val next = scheduled.poll()
        if (next == null) {
            unexpected += request.url
            error("No HTTP response scheduled for ${request.url}")
        }
        clock.advance(next.tookMs)
        return next.result.getOrThrow()
    }
}

/** `ScheduledHttpResult` in `packages/core/test/fakes.ts`. */
private class Scheduled(json: JsonObject) {
    /** How far the clock moves until the result. */
    val tookMs = json["tookMs"]?.jsonPrimitive?.long ?: 0

    /** A failure when the request could not be sent, and the port throws. */
    val result: Result<HttpResult> = if (json["type"] == JsonPrimitive("not-sent")) {
        Result.failure(IOException(json.getValue("error").jsonPrimitive.content))
    } else {
        // A scheduled body may be any JSON value; the core receives it as text.
        val body = json["body"]?.let { if (it is JsonPrimitive && it.isString) it else JsonPrimitive(it.toString()) }
        Result.success(Json.decodeFromJsonElement(JsonObject(json - "tookMs" + listOfNotNull(body?.let { "body" to it }))))
    }
}

/** Starts with the given documents and records the ones written, by name. */
private class FakeStorage(documents: Map<String, JsonElement>) : StoragePort {
    val written = ConcurrentHashMap<String, JsonElement>()
    private val documents = ConcurrentHashMap(documents)

    override suspend fun read(name: String): JsonElement = documents[name] ?: JsonNull

    override suspend fun write(name: String, document: JsonElement) {
        documents[name] = document
        written[name] = document
    }
}

private class FakeClock(iso: String) : ClockPort {
    private val now = AtomicLong(Instant.parse(iso).toEpochMilli())

    override fun now(): Long = now.get()

    fun advance(ms: Long) {
        now.addAndGet(ms)
    }
}
