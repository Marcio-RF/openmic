package io.github.marciorf.openmic.fake

import io.github.marciorf.openmic.core.HttpAdapter
import io.github.marciorf.openmic.core.HttpMethod
import io.github.marciorf.openmic.core.HttpRequest
import io.github.marciorf.openmic.core.HttpResult
import io.github.marciorf.openmic.groqkey.FAKE_KEY
import io.github.marciorf.openmic.groqkey.GroqKey
import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Test

/** With the HTTP adapter of the app. Nothing reaches the network. */
class ToFakeGroqTest {
    private val sent = mutableListOf<Request>()

    @Test
    fun `what goes to Groq goes to the fake one, with the key`() {
        send("https://api.groq.com/openai/v1/models", onEmulator = true)

        assertEquals(listOf("http://10.0.2.2:8123/openai/v1/models"), sent.map { "${it.url}" })
        assertEquals("Bearer $FAKE_KEY", sent.single().header("Authorization"))
    }

    @Test
    fun `the rest goes where it always does`() {
        val models = "https://raw.githubusercontent.com/Marcio-RF/openmic/main/models.v1.json"

        send(models, onEmulator = true)

        assertEquals(listOf(models), sent.map { "${it.url}" })
    }

    @Test
    fun `outside an emulator nothing is sent, not even to the real Groq`() {
        val result = send("https://api.groq.com/openai/v1/models", onEmulator = false)

        assertEquals(emptyList<Request>(), sent)
        assertEquals(HttpResult.NetworkError, result)
    }

    private fun send(url: String, onEmulator: Boolean) = runBlocking {
        val client = OkHttpClient.Builder().addInterceptor(ToFakeGroq(onEmulator)).addInterceptor { chain ->
            sent += chain.request()
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body("{}".toResponseBody()).build()
        }
        HttpAdapter(File("none"), { GroqKey.parse(FAKE_KEY) }, client.build())
            .send(HttpRequest(HttpMethod.GET, url, timeoutMs = 5000))
    }
}
