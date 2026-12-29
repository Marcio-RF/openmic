package io.github.marciorf.openmic.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The rules that fail a case, with a small bundle in place of the core. */
class RunCaseTest {
    @Test
    fun `a case without ports passes when the core uses none`() {
        assertEquals(withoutPorts.expect, run("null", withoutPorts))
    }

    @Test
    fun `the use of a port that the case does not have fails it`() {
        for ((field, use) in USES) assertFails(field, use, withoutPorts)
    }

    @Test
    fun `the use of a missing port fails the case even if the core hides the error`() {
        for ((field, use) in USES) assertFails(field, hidden(use), withoutPorts)
    }

    @Test
    fun `the use of a missing port is not an error that the case can expect`() {
        val expecting = withoutPorts.copy(expect = withoutPorts.expect.copy(result = json("""{ "error": "Error" }""")))
        for ((field, use) in USES) assertFails(field, use, expecting)
    }

    @Test
    fun `empty documents are a storage that the core can use`() {
        val observed = run(
            "storage.read('list').then((list) => storage.write('list', [list]))",
            withoutPorts.copy(documents = emptyMap()),
        )
        assertEquals(json("""{ "list": [null] }"""), JsonObject(observed.documents))
    }

    @Test
    fun `a scheduled response that is not used fails the case`() {
        assertFails("not used", SEND, scheduled(TIMEOUT, TIMEOUT))
    }

    @Test
    fun `a request without a scheduled response fails the case even if the core hides the error`() {
        assertFails("https://a.test", hidden(SEND), scheduled())
    }

    @Test
    fun `the clock moves before the response arrives`() {
        val case = scheduled("""{ "type": "timeout", "tookMs": 250 }""").copy(clock = "1970-01-01T00:00:01.000Z")
        assertEquals(
            json("""{ "value": [1000, "timeout", 1250] }"""),
            run("(async () => [clock.now(), (await $SEND).type, clock.now()])()", case).result,
        )
    }

    @Test
    fun `a request that is not sent makes the port throw, after its time`() {
        val case = scheduled("""{ "type": "not-sent", "error": "vault", "tookMs": 250 }""")
            .copy(clock = "1970-01-01T00:00:01.000Z")
        val observed = run("$SEND.then(() => 'sent', (error) => [error.message.includes('vault'), clock.now()])", case)
        assertEquals(json("""{ "value": [true, 1250] }"""), observed.result)
        assertEquals(1, observed.requests.size)
    }

    @Test
    fun `what the core does in the background is observed until its end`() {
        // Each read is a way to Kotlin and back.
        val work = "for (let i = 0; i < 200; i++) await storage.read('list'); await $SEND; await storage.write('late', 1);"
        val observed = run("{ (async () => { $work })(); return 'answer'; }", scheduled(TIMEOUT).copy(documents = emptyMap()))

        assertEquals(json("""{ "value": "answer" }"""), observed.result)
        assertEquals(1, observed.requests.size)
        assertEquals(json("""{ "late": 1 }"""), JsonObject(observed.documents))
    }

    @Test
    fun `a request too many in the background fails the case`() {
        val work = "for (let i = 0; i < 200; i++) await storage.read('list'); await ${hidden(SEND)};"
        assertFails(
            "https://a.test",
            "{ (async () => { $work })(); return 'answer'; }",
            scheduled().copy(documents = emptyMap()),
        )
    }

    @Test
    fun `a rejection in the background that nothing handles fails the case`() {
        assertFails("lost", "{ Promise.reject(new Error('lost')); return 'answer'; }", withoutPorts)
        assertFails(
            "lost",
            "{ (async () => { await storage.read('list'); throw new Error('lost'); })(); return 'answer'; }",
            withoutPorts.copy(documents = emptyMap()),
        )
    }

    /** [use] is the body of the only operation of the core: an expression, or a block. */
    private fun run(use: String, case: CoreCase): Observed = runBlocking {
        runCase("var OpenMicCore = { createCore: ({ http, storage, clock, system }) => ({ use: () => $use }) };", case)
    }

    private fun assertFails(message: String, use: String, case: CoreCase) {
        val error = runCatching { run(use, case) }.exceptionOrNull()
        assertNotNull("$use did not fail the case", error)
        assertTrue("$use: $error", message in error!!.message.orEmpty())
    }

    /** As the core does when it can go on without the port. */
    private fun hidden(use: String) = "(async () => { try { await $use; } catch {} })()"

    private fun scheduled(vararg results: String) = withoutPorts.copy(http = results.map(::json))

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    private companion object {
        const val SEND = "http.send({ method: 'GET', url: 'https://a.test', timeoutMs: 1 })"
        const val TIMEOUT = """{ "type": "timeout" }"""

        /** What the core uses, by the field that gives the port to the case. */
        val USES = listOf(
            "http" to SEND,
            "documents" to "storage.read('settings')",
            "documents" to "storage.write('settings', {})",
            "clock" to "clock.now()",
            "systemLanguage" to "system.language()",
        )

        val withoutPorts = CoreCase(
            description = "",
            call = CoreCase.Call("use", JsonNull),
            expect = Observed(JsonObject(mapOf("value" to JsonNull)), emptyList(), emptyMap()),
        )
    }
}
