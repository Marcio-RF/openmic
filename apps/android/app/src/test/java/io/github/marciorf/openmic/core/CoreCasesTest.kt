package io.github.marciorf.openmic.core

import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.junit.runners.Parameterized.Parameters

private val corePackage = File(System.getProperty("openmic.core")!!)

/** The bundle that goes in the app. */
val coreBundle = corePackage.resolve("dist/core.quickjs.js").readText()

/** Runs every file in `packages/core/cases`, as `run-case.ts` does in Vitest. */
@RunWith(Parameterized::class)
class CoreCasesTest(private val file: File) {
    @Test
    fun run() = runBlocking {
        // A field that this runner does not know is an error, not a skipped check.
        val case = Json.decodeFromString<CoreCase>(file.readText())
        val http = FakeHttp(case.http)
        val storage = FakeStorage(case.documents)
        val now = Instant.parse(case.clock).toEpochMilli()
        val core = Core.load(coreBundle, Ports(http, storage) { now })

        val result = core.use {
            try {
                buildJsonObject { put("value", core.call(case.call.operation, case.call.input)) }
            } catch (error: CoreException) {
                // An error the case does not expect fails with its own message.
                if ("error" !in case.expect.result) throw error
                buildJsonObject { put("error", error.name) }
            }
        }

        assertEquals(case.expect, Observed(result, http.requests, storage.written))
        assertEquals("Scheduled HTTP responses not used", 0, http.unused)
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun files(): List<Array<Any>> {
            val files = corePackage.resolve("cases").listFiles { file -> file.extension == "json" }.orEmpty()
            check(files.isNotEmpty()) { "No cases of the core found" }
            return files.sorted().map { arrayOf(NamedFile(it)) }
        }
    }
}

/** Named in the test report without the folder. */
private class NamedFile(file: File) : File(file.path) {
    override fun toString(): String = name
}

/** `CoreCase` in `packages/core/test/run-case.ts`. */
@Serializable
private data class CoreCase(
    val description: String,
    val documents: Map<String, JsonElement>,
    val clock: String,
    val http: List<JsonObject>,
    val call: Call,
    val expect: Observed,
) {
    @Serializable
    data class Call(val operation: String, val input: JsonElement)
}

@Serializable
private data class Observed(
    val result: JsonObject,
    val requests: List<JsonElement>,
    val documents: Map<String, JsonElement>,
)

/** Answers requests with the scheduled results, in order, and records them. */
private class FakeHttp(scheduled: List<JsonObject>) : HttpPort {
    val requests = mutableListOf<JsonElement>()
    private val scheduled = ArrayDeque(scheduled)
    val unused get() = scheduled.size

    override suspend fun send(request: HttpRequest): HttpResult {
        requests += Json.encodeToJsonElement(request)
        val next = checkNotNull(scheduled.removeFirstOrNull()) { "No HTTP response scheduled for ${request.url}" }
        // A scheduled body may be any JSON value; the core receives it as text.
        val body = next["body"] ?: return Json.decodeFromJsonElement(next)
        val text = if (body is JsonPrimitive && body.isString) body.jsonPrimitive.content else body.toString()
        return Json.decodeFromJsonElement(JsonObject(next + ("body" to JsonPrimitive(text))))
    }
}

/** Starts with the given documents and records the ones written, by name. */
private class FakeStorage(documents: Map<String, JsonElement>) : StoragePort {
    val written = mutableMapOf<String, JsonElement>()
    private val documents = documents.toMutableMap()

    override suspend fun read(name: String): JsonElement = documents[name] ?: JsonNull

    override suspend fun write(name: String, document: JsonElement) {
        documents[name] = document
        written[name] = document
    }
}
