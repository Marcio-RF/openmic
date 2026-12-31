package io.github.marciorf.openmic.core

import io.github.marciorf.openmic.groqkey.GroqKey
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.time.Duration
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Headers.Companion.toHeaders
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/**
 * The HTTP port of the core. A `fileRef` is the name of a file in [files], and
 * nothing outside that folder can be sent.
 *
 * This is the only place that sends the key of the user, and only in requests
 * to the fixed address of Groq. Only the tests give another [groq]. A [base] that
 * goes elsewhere is only in the tests and in the `fake` variant.
 */
class HttpAdapter(
    private val files: File,
    private val readKey: suspend () -> GroqKey?,
    base: OkHttpClient,
    private val groq: HttpUrl = GROQ,
) : HttpPort {
    // Only the limit of the whole call counts, and each request brings its own.
    private val client = base.newBuilder()
        .connectTimeout(Duration.ZERO)
        .readTimeout(Duration.ZERO)
        .writeTimeout(Duration.ZERO)
        .build()

    // A redirect from Groq comes back as the answer. The API has none, and
    // following one would take the key, the text or the audio elsewhere.
    private val groqClient = client.newBuilder().followRedirects(false).followSslRedirects(false).build()

    override suspend fun send(request: HttpRequest): HttpResult {
        val url = request.url.toHttpUrl()
        // They would become an `Authorization` header.
        require(url.username.isEmpty() && url.password.isEmpty()) { "The address has a user or a password" }
        // For OkHttp, zero is no limit.
        require(request.timeoutMs > 0) { "The request has no time limit" }
        val toGroq = url.hasSameOriginAs(groq)
        // What the user said only goes to Groq, whatever the core asks for.
        require(toGroq || request.body == null) { "Only a request to Groq has a body" }
        val key = if (toGroq) readKey() ?: return HttpResult.NoKey else null

        val prepared = Request.Builder()
            .url(url)
            .headers(request.headers.filterKeys { it.lowercase() !in ADAPTER_HEADERS }.toHeaders())
            .header("User-Agent", "OpenMic")
            .apply { if (key != null) header("Authorization", key.authorization) }
            .method(request.method.name, body(request))
            .build()
        val result = execute(if (toGroq) groqClient else client, prepared, request.timeoutMs)
        return if (key == null) result else result.without(key)
    }

    private fun body(request: HttpRequest): RequestBody? = when (val body = request.body) {
        null -> if (request.method == HttpMethod.POST) ByteArray(0).toRequestBody() else null
        is HttpBody.Json -> body.value.toString().toByteArray().toRequestBody(JSON)
        is HttpBody.Multipart -> MultipartBody.Builder().setType(MultipartBody.FORM).apply {
            for (part in body.parts) {
                if (part.value != null) {
                    addFormDataPart(part.name, part.value)
                } else {
                    // Groq tells the format by the extension, which the reference does not have.
                    addFormDataPart(part.name, "audio.wav", file(part.fileRef.orEmpty()).asRequestBody(WAV))
                }
            }
        }.build()
    }

    private fun file(reference: String): File {
        val file = File(files, reference)
        require(file.name == reference && file.isFile) { "Not a file of the app: $reference" }
        return file
    }

    /** If the answer repeats the key, it stops here: what this returns goes to the core. */
    private fun HttpResult.without(key: GroqKey) = when (this) {
        is HttpResult.Response -> copy(headers = headers.mapValues { key.redact(it.value) }, body = key.redact(body))
        else -> this
    }

    private suspend fun execute(client: OkHttpClient, request: Request, timeoutMs: Long): HttpResult {
        val call = client.newCall(request)
        call.timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
        return suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onResponse(call: Call, response: Response) {
                    val result = runCatching { response.use(::read) }.recoverCatching(::failure)
                    result.fold(continuation::resume, continuation::resumeWithException)
                }

                override fun onFailure(call: Call, e: IOException) = continuation.resume(failure(e))
            })
        }
    }

    private fun read(response: Response): HttpResult {
        val headers = response.headers.names().associate { name ->
            name.lowercase() to response.headers.values(name).joinToString(", ")
        }
        return HttpResult.Response(response.code, headers, response.body.string())
    }

    private fun failure(error: Throwable): HttpResult = when (error) {
        is InterruptedIOException -> HttpResult.Timeout
        is IOException -> HttpResult.NetworkError
        else -> throw error
    }

    private companion object {
        val GROQ = "https://api.groq.com".toHttpUrl()
        val ADAPTER_HEADERS = setOf("authorization", "host")
        val JSON = "application/json".toMediaType()
        val WAV = "audio/wav".toMediaType()

        fun HttpUrl.hasSameOriginAs(other: HttpUrl) =
            scheme == other.scheme && host == other.host && port == other.port
    }
}
