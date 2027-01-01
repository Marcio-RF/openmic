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

    /** `TextClipboard` marks each text as sensitive. */
    @Test
    fun `only one file writes to the clipboard`() {
        val writers = sources.filter { (_, code) -> Regex("""setPrimaryClip|setText\(.*[cC]lip""").containsMatchIn(code) }

        assertEquals(listOf("TextClipboard.kt"), writers.map { it.first })
        assertTrue("IS_SENSITIVE" in writers.single().second)
    }

    /** The resources of a service can have the language from before: see `inAppLanguage`. */
    @Test
    fun `each text of a service is in the language of the app`() {
        val inServices = sources.filter { (name, code) ->
            name in listOf("CoreService.kt", "FieldService.kt", "ServiceForeground.kt") || "package io.github.marciorf.openmic.widget" in code
        }
        val texts = inServices.flatMap { (name, code) ->
            Regex(""".*\b(?:getString|summary)\(.*""").findAll(code).map { "$name: ${it.value.trim()}" }
        }

        assertTrue("$texts", texts.size > 10)
        assertEquals(emptyList<String>(), texts.filter { Regex("""(?<!\btexts\.)\b(?:getString|summary)\(""").containsMatchIn(it) })
    }

    /** Those of `AppLog`, and of the functions `log` that the modules get. */
    @Test
    fun `each value that the app logs is in the list of those that say nothing of the user`() {
        val calls = sources.flatMap { (name, code) -> CALL.findAll(code).map { name to it.value } }

        assertTrue("$calls", calls.size > 25)
        val values = calls.flatMap { (name, call) -> valuesOf(call).map { "$name: $it" } }.toSet()
        assertEquals("new here: is it a number, a state, or a type whose toString hides the text?", emptySet<String>(), values - HARMLESS)
        assertEquals("no longer logged", emptySet<String>(), HARMLESS - values)
    }

    /** What the guard has to see, whatever the name of the function and in how many lines. */
    @Test
    fun `the guard of the log sees each value of a call`() {
        for ((code, values) in listOf(
            """log("Nothing (at all)")""" to emptyList(),
            """log("It failed: ${'$'}{error.kinds()}")""" to emptyList(),
            """AppLog.warning("It failed", error)""" to emptyList(),
            """AppLog.info("It failed: ${'$'}error")""" to listOf("\$error"),
            """AppLog.info(\n    "It failed: ${'$'}{error.message}",\n)""" to listOf("\$error.message"),
            """log("Said ${'$'}transcript, ${'$'}{result.text}")""" to listOf("\$transcript", "\$result.text"),
            """log(text)""" to listOf("text"),
            """log("Said " + words.joinToString(" "))""" to listOf("words.joinToString()"),
        )) {
            assertEquals(code, values, valuesOf(checkNotNull(CALL.find(code.replace("\\n", "\n"))).value))
        }
    }

    private companion object {
        /** The name and the text of each file, without the comments. */
        val sources = listOf("main", "real", "fake").flatMap { File("src/$it/java").walk() }.filter { it.extension == "kt" }.map { file ->
            file.name to file.readText().replace(Regex("""(?s)/\*.*?\*/|(?-s)(?m)^\s*//.*$"""), "")
        }

        /** With what is inside of its parentheses, up to three deep. */
        val CALL = Regex("""\b(AppLog\.\w+|log)\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)""")
        private val STRING = Regex(""""(?:[^"\\]|\\.)*"""")
        private val INSIDE_STRING = Regex("""\$\{([^}]*)\}|\$(\w+)""")

        /** Only the types of an exception, which `AppLog` also gives of the one that it gets. */
        private val KINDS = Regex("""\$\w+\.kinds\(\)""")

        /** All that is not a fixed text. What is inside of a string begins with a dollar sign. */
        fun valuesOf(call: String): List<String> {
            val inside = STRING.findAll(call).flatMap { INSIDE_STRING.findAll(it.value) }
                .map { "$" + it.groupValues[1].ifEmpty { it.groupValues[2] } }
                .filterNot(KINDS::matches)
            val arguments = call.substringAfter('(').substringBeforeLast(')').replace(STRING, "").split(',', '+')
                .map(String::trim)
                .filterNot { it.isEmpty() || (it == "error" && call.startsWith("AppLog.")) }
            return inside.toList() + arguments
        }

        /** Before a value enters here: it is a number, a state, or a type whose `toString` hides what the user said. */
        val HARMLESS = setOf(
            // The loggers that the modules get, whose own calls are also here.
            "CoreService.kt: it",
            "FieldService.kt: it",
            // Made of the types of the exception.
            "KeyVault.kt: message",
            // One of the fixed texts of the calls.
            "CoreService.kt: failed",
            "Dictation.kt: \$step",
            "DictionaryFiles.kt: \$done",
            // How many Termos an import brought, and in how many milliseconds.
            "DictionaryFiles.kt: \$took.inWholeMilliseconds",
            "DictionaryFiles.kt: \$added",
            "DictionaryFiles.kt: \$joined",
            "DictionaryFiles.kt: \$unchanged",
            "DictionaryFiles.kt: \$refused.size",
            // The state of the ports, with no document of the user.
            "CoreService.kt: \$state.value",
            "FieldService.kt: \$now",
            // The package of the app that has the field.
            "FieldService.kt: \$app",
            "FieldService.kt: \$attempt",
            "Dictation.kt: \$audio.durationMs",
            "Dictation.kt: \$audio.loudnessDb",
            "Dictation.kt: \$audio.voicePeriods",
            "Dictation.kt: \$result",
            "Dictation.kt: \$problem",
            "Dictation.kt: \$now.problem",
            "Dictation.kt: \$touched.elapsedNow().inWholeMilliseconds",
            // How an observation ended, and the numbers of a comparison.
            "Learning.kt: \$end",
            "Learning.kt: \$observed.outcome",
            "Learning.kt: \$inserted",
            "Learning.kt: \$inField",
            "Learning.kt: \$asked.elapsedNow().inWholeMilliseconds",
            "Learning.kt: \$learned",
        )
    }
}
