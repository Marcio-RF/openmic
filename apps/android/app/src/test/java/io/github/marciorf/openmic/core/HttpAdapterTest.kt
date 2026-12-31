package io.github.marciorf.openmic.core

import io.github.marciorf.openmic.groqkey.FAKE_KEY
import io.github.marciorf.openmic.groqkey.GroqKey
import io.github.marciorf.openmic.groqkey.VaultException
import java.io.File
import java.net.InetAddress
import java.io.ByteArrayOutputStream
import java.io.PrintStream
import java.util.concurrent.TimeUnit
import java.util.logging.Level
import java.util.logging.Logger
import java.util.logging.SimpleFormatter
import java.util.logging.StreamHandler
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Against a fake server on this computer. Nothing here reaches Groq. */
class HttpAdapterTest {
    @get:Rule
    val files = TemporaryFolder()

    private val server = MockWebServer()
    private val url get() = at("other.test")
    private val groqUrl get() = at(FAKE_GROQ)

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
                url = groqUrl,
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

        server.enqueue(MockResponse())

        val headers = mapOf("authorization" to "Bearer x", "HOST" to "example.test")
        send(request().copy(headers = headers))
        send(request().copy(url = groqUrl, headers = headers))

        val received = server.takeRequest()
        assertNull(received.headers["Authorization"])
        assertEquals("other.test:${server.port}", received.headers["Host"])
        val toGroq = server.takeRequest()
        assertEquals(listOf("Bearer $FAKE_KEY"), toGroq.headers.values("Authorization"))
        assertEquals("$FAKE_GROQ:${server.port}", toGroq.headers["Host"])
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
    fun `the key goes to Groq and the answer comes back`() {
        server.enqueue(MockResponse.Builder().code(429).addHeader("Retry-After", "12").body("slow").build())

        val result = send(request().copy(url = groqUrl)) as HttpResult.Response

        assertEquals(listOf(429, "12", "slow"), listOf(result.status, result.headers["retry-after"], result.body))
        assertEquals(listOf("Bearer $FAKE_KEY"), server.takeRequest().headers.values("Authorization"))
    }

    @Test
    fun `requests to other addresses go without the key`() {
        for (host in OTHER_HOSTS) {
            server.enqueue(MockResponse())
            send(request().copy(url = at(host)))
            assertWithoutKey(server)
        }
    }

    @Test
    fun `another port of the same host does not get the key`() {
        MockWebServer().use { other ->
            other.start()
            other.enqueue(MockResponse())

            send(request().copy(url = at(FAKE_GROQ, other)))

            assertWithoutKey(other)
        }
    }

    @Test
    fun `only the exact address of Groq gets the key`() {
        fun authorization(url: String): String? {
            val sent = mutableListOf<Request>()
            runBlocking { shipped(sent).send(request().copy(url = url)) }
            return sent.single().header("Authorization")
        }

        for (url in listOf(
            "https://api.groq.com/openai/v1/models",
            "https://api.groq.com:443/openai/v1/models",
            "HTTPS://API.GROQ.COM/openai/v1/models",
        )) {
            assertEquals(url, "Bearer $FAKE_KEY", authorization(url))
        }
        for (url in listOf(
            "http://api.groq.com/openai/v1/models",
            "http://api.groq.com:443/openai/v1/models",
            "https://api.groq.com:8443/openai/v1/models",
            "https://groq.com/openai/v1/models",
            "https://api.groq.com.evil.test/openai/v1/models",
            "https://evil-api.groq.com/openai/v1/models",
            "https://api.groq.com./openai/v1/models",
            "https://api.groq.co/openai/v1/models",
            "https://api-groq.com/openai/v1/models",
            // The first letter is Cyrillic.
            "https://\u0430pi.groq.com/openai/v1/models",
            "https://evil.test/https://api.groq.com/openai/v1/models",
            "https://evil.test/?api.groq.com",
            "https://evil.test/#@api.groq.com",
            "https://evil.test\\@api.groq.com/openai/v1/models",
            "https://raw.githubusercontent.com/models.json",
        )) {
            assertNull(url, authorization(url))
        }
    }

    /** The core and the adapter each have the address of Groq. */
    @Test
    fun `the requests that the core makes to Groq get the key, and the one for the models file does not`() {
        val requests = wire("http-request.json").mapValues { Json.decodeFromJsonElement<HttpRequest>(it.value) }
        files.newFile("recording-7")

        for ((name, request) in requests) {
            val sent = mutableListOf<Request>()
            runBlocking { shipped(sent).send(request) }
            val expected = if (name == "models") null else "Bearer $FAKE_KEY"
            assertEquals(name, expected, sent.single().header("Authorization"))
        }
    }

    @Test
    fun `a redirect from Groq is not followed`() {
        for (target in listOf(at("other.test"), at(FAKE_GROQ))) {
            server.enqueue(redirect(target))

            // Following it would find no answer.
            val result = send(request().copy(url = groqUrl, timeoutMs = 1000))

            assertEquals(target, 302, (result as? HttpResult.Response)?.status)
        }
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `a redirect from another address is followed without the key, even to Groq`() {
        for (host in listOf("api.groq.test", FAKE_GROQ)) {
            server.enqueue(redirect(at(host)))
            server.enqueue(MockResponse.Builder().body("arrived").build())

            val result = send(request()) as HttpResult.Response

            assertEquals("arrived", result.body)
            repeat(2) { assertWithoutKey(server) }
        }
    }

    @Test
    fun `an answer that repeats the key comes back without it`() {
        server.enqueue(MockResponse.Builder().code(401).addHeader("X-Echo", FAKE_KEY).body("Bad: $FAKE_KEY").build())

        val result = send(request().copy(url = groqUrl)) as HttpResult.Response

        assertEquals("[key]", result.headers["x-echo"])
        assertEquals("Bad: [key]", result.body)
    }

    @Test
    fun `without a key that can be read nothing is sent to Groq, and the others do not need it`() {
        val noKey = adapter { null }
        val noVault = adapter { throw VaultException("no vault") }

        assertEquals(HttpResult.NoKey, runBlocking { noKey.send(request().copy(url = groqUrl)) })
        assertThrows(VaultException::class.java) {
            runBlocking { noVault.send(request().copy(url = groqUrl)) }
        }
        assertEquals(0, server.requestCount)

        for (adapter in listOf(noKey, noVault)) {
            server.enqueue(MockResponse())
            assertTrue(runBlocking { adapter.send(request()) } is HttpResult.Response)
        }
    }

    @Test
    fun `what the user said goes nowhere but to Groq`() {
        File(files.root, "speech.wav").writeText("audio")
        for (body in listOf(
            HttpBody.Json(JsonPrimitive("Olá")),
            HttpBody.Multipart(listOf(HttpBody.Part("file", fileRef = "speech.wav"))),
        )) {
            assertThrows(IllegalArgumentException::class.java) {
                send(request().copy(method = HttpMethod.POST, body = body))
            }
        }
        assertEquals(0, server.requestCount)
    }

    /** From an answer, a redirect and the failures, with all that OkHttp can log. */
    @Test
    fun `the key appears neither in logs nor in an exception`() {
        val missing = HttpBody.Multipart(listOf(HttpBody.Part("file", fileRef = "missing.wav")))
        val toGroq = request().copy(url = groqUrl)
        val failures = mutableListOf<Throwable>()

        val logged = captureLogs {
            server.enqueue(MockResponse())
            send(toGroq)
            server.enqueue(redirect(url))
            send(toGroq)
            server.enqueue(MockResponse.Builder().body("late").headersDelay(2, TimeUnit.SECONDS).build())
            assertEquals(HttpResult.Timeout, send(toGroq.copy(timeoutMs = 200)))
            runCatching { send(toGroq.copy(method = HttpMethod.POST, body = missing)) }.onFailure(failures::add)
            runCatching { send(toGroq.copy(headers = mapOf("X-Test" to "a\nb"))) }.onFailure(failures::add)
            val closed = MockWebServer().apply { start() }
            val address = closed.url("/")
            closed.close()
            assertEquals(HttpResult.NetworkError, runBlocking {
                adapter(address) { GroqKey.parse(FAKE_KEY) }.send(toGroq.copy(url = "$address"))
            })
        }

        assertEquals("Bearer $FAKE_KEY", server.takeRequest().headers["Authorization"])
        assertTrue(logged, "okhttp3" in logged)
        assertEquals(2, failures.size)
        for (text in failures.map { it.stackTraceToString() } + logged) assertFalse(text, FAKE_KEY in text)
    }

    @Test
    fun `the models file is asked of GitHub without an authorization`() {
        val request = Json.decodeFromJsonElement<HttpRequest>(wire("http-request.json").getValue("models"))
        val address = request.url.toHttpUrl()
        assertEquals("raw.githubusercontent.com", address.host)
        server.enqueue(MockResponse.Builder().body("{}").build())

        val result = send(request.copy(url = at("raw.test", path = address.encodedPath))) as HttpResult.Response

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
    fun `a recording crosses to the core as a reference, and the adapter sends its bytes as a WAV`() = runBlocking {
        val bytes = ByteArray(300_000) { (it % 251).toByte() }
        File(files.root, "recording-7").writeBytes(bytes)
        server.enqueue(MockResponse())
        val bundle = """
            var OpenMicCore = { createCore: ({ http }) => ({
              upload: ({ url, fileRef }) => http.send({
                method: "POST", url, timeoutMs: 5000,
                body: { type: "multipart", parts: [{ name: "model", value: "whisper" }, { name: "file", fileRef }] },
              }).then((result) => result.type),
            }) };
        """
        val input = JsonObject(mapOf("url" to JsonPrimitive(groqUrl), "fileRef" to JsonPrimitive("recording-7")))

        val answer = Core.load(bundle, Ports(adapter(), DocumentFolder(files.root), { 0 }, { "" }))
            .use { it.call("upload", input) }

        assertEquals(JsonPrimitive("response"), answer)
        val received = server.takeRequest()
        assertTrue(received.headers["Content-Type"]!!.startsWith("multipart/form-data; boundary="))
        val body = received.body!!.toByteArray().toString(Charsets.ISO_8859_1)
        assertTrue("name=\"model\"" in body && "whisper" in body)
        // Groq tells the format by the extension, which the reference does not have.
        val file = body.substringAfter("name=\"file\"; ").substringBefore("\r\n\r\n")
        assertEquals("filename=\"audio.wav\"\r\nContent-Type: audio/wav", file)
        assertTrue(bytes.toString(Charsets.ISO_8859_1) in body)
    }

    @Test
    fun `a reference to a file outside the folder, or that does not exist, is refused`() {
        val folder = files.newFolder("audio")
        files.newFile("secret.json")
        val adapter = HttpAdapter(folder, { GroqKey.parse(FAKE_KEY) }, client, groqUrl.toHttpUrl())

        for (reference in listOf("../secret.json", File(files.root, "secret.json").path, "missing.m4a", "")) {
            val body = HttpBody.Multipart(listOf(HttpBody.Part("file", fileRef = reference)))
            val sent = runCatching {
                runBlocking { adapter.send(request().copy(method = HttpMethod.POST, url = groqUrl, body = body)) }
            }
            assertTrue("$reference: $sent", sent.exceptionOrNull() is IllegalArgumentException)
        }
        assertEquals(0, server.requestCount)
    }

    private fun request() = HttpRequest(HttpMethod.GET, url, timeoutMs = 5000)

    private fun redirect(target: String) = MockResponse.Builder().code(302).addHeader("Location", target).build()

    private fun at(host: String, server: MockWebServer = this.server, path: String = "/path") =
        server.url(path).newBuilder().host(host).build().toString()

    /** Every host is the fake server, and not what DNS says. */
    private val client = OkHttpClient.Builder().dns { listOf(InetAddress.getLoopbackAddress()) }.build()

    private fun adapter(groq: HttpUrl = groqUrl.toHttpUrl(), readKey: suspend () -> GroqKey? = { GroqKey.parse(FAKE_KEY) }) =
        HttpAdapter(files.root, readKey, client, groq)

    private fun send(request: HttpRequest) = runBlocking { adapter().send(request) }

    /** With the real address of Groq. The requests go to [sent] and not to the network. */
    private fun shipped(sent: MutableList<Request>): HttpAdapter {
        val nowhere = OkHttpClient.Builder().addInterceptor { chain ->
            sent += chain.request()
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body("{}".toResponseBody()).build()
        }
        return HttpAdapter(files.root, { GroqKey.parse(FAKE_KEY) }, nowhere.build())
    }

    private fun assertWithoutKey(server: MockWebServer) {
        val received = server.takeRequest()
        assertNull("${received.url}", received.headers["Authorization"])
        assertFalse("${received.url}", FAKE_KEY in "${received.requestLine}\n${received.headers}")
    }

    /** What the libraries log at the most detailed level, and what goes to the console. */
    private fun captureLogs(action: () -> Unit): String {
        val text = ByteArrayOutputStream()
        val handler = StreamHandler(text, SimpleFormatter()).apply { setLevel(Level.ALL) }
        // By name: on Android, OkHttp detaches its loggers from the root.
        val loggers = listOf("", "okhttp3.OkHttpClient", "okhttp3.internal.http2.Http2", "okhttp3.internal.concurrent.TaskRunner")
            .map(Logger::getLogger)
        val levels = loggers.map { it.level }
        val console = System.out to System.err
        PrintStream(text, true).let {
            System.setOut(it)
            System.setErr(it)
        }
        for (logger in loggers) {
            logger.level = Level.ALL
            logger.addHandler(handler)
        }
        try {
            action()
        } finally {
            for ((logger, level) in loggers zip levels) {
                logger.removeHandler(handler)
                logger.level = level
            }
            handler.flush()
            System.setOut(console.first)
            System.setErr(console.second)
        }
        return text.toString()
    }

    private companion object {
        /** Names that the tests point at the fake server. */
        const val FAKE_GROQ = "groq.test"
        val OTHER_HOSTS = listOf("other.test", "groq.test.evil.test", "evilgroq.test", "api.groq.test", "groq.test.")
    }
}
