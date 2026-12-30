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

    /** With an exception, `Log` also writes its message and those of its causes. */
    @Test
    fun `no line that the app logs takes an exception or a message of one`() {
        val calls = File("src/main/java").walk().filter { it.extension == "kt" }.flatMap { file ->
            file.readLines().filter { LOG.containsMatchIn(it) }.map { "${file.name}: ${it.trim()}" }
        }.toList()

        assertTrue("$calls", calls.size > 5)
        assertEquals(emptyList<String>(), calls.filter { THIRD_ARGUMENT.containsMatchIn(it) || MESSAGE.containsMatchIn(it) })
    }

    private companion object {
        val LOG = Regex("""\bLog\.[a-z]+\(""")
        val THIRD_ARGUMENT = Regex("""\bLog\.[a-z]+\([^,]+, *("[^"]*"|\w+), *\w""")
        val MESSAGE = Regex("""\.message|\$(error|\{error})""")
    }
}
