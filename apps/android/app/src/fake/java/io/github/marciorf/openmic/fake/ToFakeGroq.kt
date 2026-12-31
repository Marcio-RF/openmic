package io.github.marciorf.openmic.fake

import java.io.IOException
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.Response

/** The computer of the emulator. `tools/fake-groq` has the port too, and `fake_groq.xml` the host. */
private val FAKE_GROQ = "http://10.0.2.2:8123".toHttpUrl()

/**
 * Sends to the fake Groq, without encryption, what is for the real one. Outside
 * an emulator nothing gets here: see [OnlyOnEmulator]. This refuses it too,
 * because a test can reach it.
 */
class ToFakeGroq(private val onEmulator: Boolean) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        if (!onEmulator) throw IOException("The fake Groq is only for an emulator")
        val request = chain.request()
        if (request.url.host != "api.groq.com") return chain.proceed(request)
        val url = request.url.newBuilder().scheme(FAKE_GROQ.scheme).host(FAKE_GROQ.host).port(FAKE_GROQ.port).build()
        return chain.proceed(request.newBuilder().url(url).build())
    }
}
