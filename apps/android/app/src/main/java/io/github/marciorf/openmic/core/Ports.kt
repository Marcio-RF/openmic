package io.github.marciorf.openmic.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/** What Android gives the core: `Ports` in `packages/core/src/ports.ts`. */
class Ports(val http: HttpPort, val storage: StoragePort, val clock: ClockPort, val system: SystemPort)

interface HttpPort {
    /** Throws only when the request could not be sent at all. */
    suspend fun send(request: HttpRequest): HttpResult
}

interface StoragePort {
    /** `JsonNull` when there is no document with that name. */
    suspend fun read(name: String): JsonElement

    suspend fun write(name: String, document: JsonElement)
}

fun interface ClockPort {
    /** Milliseconds since the Unix epoch. */
    fun now(): Long
}

fun interface SystemPort {
    /** The language tag of the system, such as `pt-BR`. Empty when it is not known. */
    suspend fun language(): String
}

@Serializable
data class HttpRequest(
    val method: HttpMethod,
    val url: String,
    val timeoutMs: Long,
    val headers: Map<String, String> = emptyMap(),
    val body: HttpBody? = null,
)

@Serializable
enum class HttpMethod { GET, POST }

@Serializable
sealed interface HttpBody {
    @Serializable
    @SerialName("json")
    data class Json(val value: JsonElement) : HttpBody

    @Serializable
    @SerialName("multipart")
    data class Multipart(val parts: List<Part>) : HttpBody

    /** Has either a [value] or a [fileRef], the name of a file that the adapter reads. */
    @Serializable
    data class Part(val name: String, val value: String? = null, val fileRef: String? = null) {
        init {
            require((value == null) != (fileRef == null)) { "A part has either a value or a file" }
        }
    }
}

@Serializable
sealed interface HttpResult {
    /** Header names are lowercase. */
    @Serializable
    @SerialName("response")
    data class Response(val status: Int, val headers: Map<String, String>, val body: String) : HttpResult

    @Serializable
    @SerialName("timeout")
    data object Timeout : HttpResult

    @Serializable
    @SerialName("network-error")
    data object NetworkError : HttpResult

    /** The request was to Groq and there is no saved key, so it was not sent. */
    @Serializable
    @SerialName("no-key")
    data object NoKey : HttpResult
}
