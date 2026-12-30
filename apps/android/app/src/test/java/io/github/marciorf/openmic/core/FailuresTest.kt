package io.github.marciorf.openmic.core

import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FailuresTest {
    @Test
    fun `a failure is logged by its types, without the messages, which can quote what was said`() {
        val error = IOException("Olá", CoreException("SyntaxError", "Unexpected token in Olá"))

        assertEquals("IOException, CoreException(SyntaxError)", error.kinds())
    }

    @Test
    fun `only one file writes to the log of Android`() {
        val writers = sources.filter { (_, code) -> Regex("""\bLog\b|println\(|printStackTrace""").containsMatchIn(code) }

        assertEquals(listOf("AppLog.kt"), writers.map { it.first })
    }

    /** Those of `AppLog`, and of the functions `log` that the modules get. */
    @Test
    fun `no line that the app logs has a message of an exception, a text, or a key`() {
        val calls = sources.flatMap { (name, code) -> CALL.findAll(code).map { "$name: ${it.value}" } }

        assertTrue("$calls", calls.size > 25)
        assertEquals(emptyList<String>(), calls.filter { FORBIDDEN.containsMatchIn(it) })
    }

    /** What the guard has to see, whatever the name of the function and in how many lines. */
    @Test
    fun `the guard of the log sees what must not be there`() {
        for ((code, isAllowed) in listOf(
            """log("It failed: ${'$'}{error.kinds()}")""" to true,
            """AppLog.warning("It failed", error)""" to true,
            """AppLog.info("The insertion stopped")""" to true,
            """AppLog.info("It failed: ${'$'}error")""" to false,
            """AppLog.info(\n    "It failed: ${'$'}{error.message}",\n)""" to false,
            """log("It failed: ${'$'}{cause.message}")""" to false,
            """log("Said ${'$'}text")""" to false,
            """log("Said ${'$'}{result.text}")""" to false,
            """log(text)""" to false,
            """AppLog.info("The key is ${'$'}key")""" to false,
        )) {
            val call = CALL.find(code.replace("\\n", "\n"))?.value.orEmpty()
            assertEquals(code, isAllowed, call.isNotEmpty() && !FORBIDDEN.containsMatchIn(call))
        }
    }

    private companion object {
        /** The name and the text of each file, without the comments. */
        val sources = File("src/main/java").walk().filter { it.extension == "kt" }.map { file ->
            file.name to file.readText().replace(Regex("""(?s)/\*.*?\*/|(?-s)(?m)^\s*//.*$"""), "")
        }.toList()

        /** With what is inside of its parentheses, up to three deep. */
        val CALL = Regex("""\b(AppLog\.\w+|log)\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)""")
        val FORBIDDEN = Regex("""\.message\b|\$\{?error\}?(?!\.kinds)|\b(text|key|said|term)\b(?=[})])|\$(text|key|said|term)\b""")
    }
}
