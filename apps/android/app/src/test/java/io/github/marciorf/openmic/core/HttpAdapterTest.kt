package io.github.marciorf.openmic.core

import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class HttpAdapterTest {
    @get:Rule
    val files = TemporaryFolder()

    private val server = MockWebServer()
    private val url get() = server.url("/path").toString()

    @Before
    fun start() = server.start()

    @After
    fun stop() = server.close()

    @Test
    fun `a response comes back whatever its status, with lowercase header names`() {
        server.enqueue(MockResponse.Builder().code(503).addHeader("Retry-After", "7").body("ocupado, não").build())

        val result = send(request()) as HttpResult.Response

        assertEquals(503, result.status)
        assertEquals("7", result.headers["retry-after"])
        assertEquals("ocupado, não", result.body)
    }

    @Test
    fun `a JSON body goes with its type and the given headers`() {
        server.enqueue(MockResponse())

        send(
            request().copy(
                method = HttpMethod.POST,
                headers = mapOf("X-Test" to "1"),
                body = HttpBody.Json(JsonObject(mapOf("a" to JsonPrimitive("é")))),
            ),
        )

        val received = server.takeRequest()
        assertEquals("POST", received.method)
        assertEquals("application/json", received.headers["Content-Type"])
        assertEquals("1", received.headers["X-Test"])
        assertEquals("OpenMic", received.headers["User-Agent"])
        assertEquals("{\"a\":\"é\"}", received.body!!.utf8())
    }

    @Test
    fun `an authorization or a host that the core gives is dropped`() {
        server.enqueue(MockResponse())

        send(request().copy(headers = mapOf("authorization" to "Bearer x", "HOST" to "example.test")))

        val received = server.takeRequest()
        assertNull(received.headers["Authorization"])
        assertEquals("${server.hostName}:${server.port}", received.headers["Host"])
    }

    @Test
    fun `the time limit covers the whole answer`() {
        // Each piece arrives well within the limit.
        server.enqueue(
            MockResponse.Builder().body("0123456789".repeat(10)).throttleBody(10, 100, TimeUnit.MILLISECONDS).build(),
        )

        assertEquals(HttpResult.Timeout, send(request().copy(timeoutMs = 400)))
    }

    @Test
    fun `a request that finds no server is a network error`() {
        val address = url
        server.close()

        assertEquals(HttpResult.NetworkError, send(request().copy(url = address)))
    }

    @Test
    fun `a request to Groq is not sent, because there is no key yet`() {
        for (url in listOf("https://api.groq.com/openai/v1/models", "https://API.groq.com:443/")) {
            assertEquals(HttpResult.NoKey, send(request().copy(url = url)))
        }
    }

    @Test
    fun `the models file is asked of GitHub without an authorization`() {
        val request = Json.decodeFromJsonElement<HttpRequest>(wire("http-request.json").getValue("models"))
        val address = request.url.toHttpUrl()
        assertEquals("raw.githubusercontent.com", address.host)
        server.enqueue(MockResponse.Builder().body("{}").build())

        val result = send(request.copy(url = server.url(address.encodedPath).toString())) as HttpResult.Response

        assertEquals("{}", result.body)
        val received = server.takeRequest()
        assertEquals("GET /Marcio-RF/openmic/main/models.v1.json HTTP/1.1", received.requestLine)
        assertNull(received.headers["Authorization"])
    }

    @Test
    fun `an address with a user and a password is refused`() {
        assertThrows(IllegalArgumentException::class.java) {
            send(request().copy(url = url.replace("http://", "http://user:password@")))
        }
    }

    @Test
    fun `a file crosses to the core as a reference, and the adapter sends its bytes`() = runBlocking {
        val bytes = ByteArray(300_000) { (it % 251).toByte() }
        File(files.root, "speech.m4a").writeBytes(bytes)
        server.enqueue(MockResponse())
        val bundle = """
            var OpenMicCore = { createCore: ({ http }) => ({
              upload: ({ url, fileRef }) => http.send({
                method: "POST", url, timeoutMs: 5000,
                body: { type: "multipart", parts: [{ name: "model", value: "whisper" }, { name: "file", fileRef }] },
              }).then((result) => result.type),
            }) };
        """
        val input = JsonObject(mapOf("url" to JsonPrimitive(url), "fileRef" to JsonPrimitive("speech.m4a")))

        val answer = Core.load(bundle, Ports(HttpAdapter(files.root), DocumentFolder(files.root), { 0 }, { "" }))
            .use { it.call("upload", input) }

        assertEquals(JsonPrimitive("response"), answer)
        val received = server.takeRequest()
        assertTrue(received.headers["Content-Type"]!!.startsWith("multipart/form-data; boundary="))
        val body = received.body!!.toByteArray().toString(Charsets.ISO_8859_1)
        assertTrue("name=\"model\"" in body && "whisper" in body)
        assertTrue("name=\"file\"; filename=\"speech.m4a\"" in body)
        assertTrue(bytes.toString(Charsets.ISO_8859_1) in body)
    }

    @Test
    fun `a reference to a file outside the folder, or that does not exist, is refused`() {
        val folder = files.newFolder("audio")
        files.newFile("secret.json")
        val adapter = HttpAdapter(folder)

        for (reference in listOf("../secret.json", File(files.root, "secret.json").path, "missing.m4a", "")) {
            val body = HttpBody.Multipart(listOf(HttpBody.Part("file", fileRef = reference)))
            val sent = runCatching {
                runBlocking { adapter.send(request().copy(method = HttpMethod.POST, body = body)) }
            }
            assertTrue("$reference: $sent", sent.exceptionOrNull() is IllegalArgumentException)
        }
        assertEquals(0, server.requestCount)
    }

    private fun request() = HttpRequest(HttpMethod.GET, url, timeoutMs = 5000)

    private fun send(request: HttpRequest) = runBlocking { HttpAdapter(files.root).send(request) }
}
