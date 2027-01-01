package io.github.marciorf.openmic.dictionary

import io.github.marciorf.openmic.core.wire
import io.github.marciorf.openmic.dictionary.CoreWithTerms.Companion.DAMAGED
import io.github.marciorf.openmic.dictionary.CoreWithTerms.Companion.test
import io.github.marciorf.openmic.dictionary.DictionaryFiles.Companion.MOST_BYTES
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.yield
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the real core, and streams in the place of the files that Android opens. */
class DictionaryFilesTest {
    /** `dictionary_file.rs` reads and writes this same file, and `wire.test.ts` makes it with the core. */
    private val shared = wire("dictionary-file.json")

    @Test
    fun `a file that Windows exported comes in whole`() = test {
        import(shared.toString())

        assertEquals(DictionaryImport.Imported(added = 3, joined = 0, unchanged = 0, refused = emptyList()), files.state.value.outcome)
        val terms = listOf(
            Term("Kaelith Conceição", listOf("caelite conceição", "“kai” lite"), Term.Origin.MANUAL),
            Term("OpenMic", emptyList(), Term.Origin.LEARNED),
            Term("C:\\Vortana \"7\" 🎤", listOf("vortena, sete"), Term.Origin.MANUAL),
        )
        assertEquals(terms, this.terms)
    }

    @Test
    fun `an export writes the file that Windows reads, in UTF-8`() = test {
        import(shared.toString())
        val file = ByteArrayOutputStream()

        files.exportTo { file }.join()

        assertEquals(DictionaryFilesState(FileOutcome.Exported), files.state.value)
        val text = file.toByteArray().decodeToString(throwOnInvalidSequence = true)
        assertEquals(shared, Json.parseToJsonElement(text))
        assertTrue("for a person to read: $text", text.startsWith("{\n  \"") && text.endsWith("}\n"))
    }

    @Test
    fun `an import adds to what is there, tells what it did, and keeps the form`() = test {
        add("Kaelith")
        add("OpenMic")
        list.write(Draft("Half wri"))

        import(
            """{ "format": "openmic-dictionary", "version": 1, "terms": [
              { "spelling": "Kaelith", "heardForms": ["quei lite"], "origin": "manual" },
              { "spelling": "OpenMic", "heardForms": [], "origin": "manual" },
              { "spelling": "Vortana", "heardForms": ["casa", "quei lite"], "origin": "learned" },
              { "spelling": "Quei Lite", "heardForms": [], "origin": "manual" },
              { "spelling": " ", "heardForms": [], "origin": "manual" }
            ] }""",
        )

        val refused = listOf(
            ImportRefusal("", TermRefusal.NoSpelling),
            ImportRefusal("Kaelith", TermRefusal.HeardFormTaken("quei lite", "Quei Lite")),
            ImportRefusal("Vortana", TermRefusal.CommonWord("casa")),
            ImportRefusal("Vortana", TermRefusal.HeardFormTaken("quei lite", "Quei Lite")),
        )
        assertEquals(DictionaryImport.Imported(added = 2, joined = 0, unchanged = 2, refused), files.state.value.outcome)
        assertEquals(listOf("Kaelith", "OpenMic", "Vortana", "Quei Lite"), spellings)
        assertEquals(Draft("Half wri"), list.draft)
    }

    @Test
    fun `the log has how many came in and how long it took, and no Termo`() = test {
        add("OpenMic")
        import(
            """{ "format": "openmic-dictionary", "version": 1, "terms": [
              { "spelling": "Kaelith", "heardForms": ["casa"], "origin": "manual" },
              { "spelling": "Vortana", "heardForms": ["vortena"], "origin": "manual" },
              { "spelling": "OpenMic", "heardForms": ["open maique"], "origin": "manual" }
            ] }""",
        )

        val expected = Regex("""Dicionário imported in \d+ ms: 2 new, 1 joined, 0 unchanged, 1 left out""")
        assertTrue("$log", log.size == 1 && expected.matches(log.single()))
    }

    @Test
    fun `the mark that some editors leave at the start does not matter`() = test {
        import("\uFEFF$shared")

        assertEquals(3, spellings?.size)
    }

    @Test
    fun `a file of anything else changes nothing, and the core goes on`() = test {
        add("OpenMic")
        for ((name, bytes) in mapOf(
            "empty" to ByteArray(0),
            "a photo" to byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0),
            "not UTF-8" to shared.toString().toByteArray(Charsets.ISO_8859_1),
            "UTF-16" to shared.toString().toByteArray(Charsets.UTF_16),
            "cut" to shared.toString().dropLast(1).toByteArray(),
            "with more after it" to "$shared and more".toByteArray(),
            "a word without quotes" to """{ "format": word }""".toByteArray(),
            "another JSON" to """{ "version": 1 }""".toByteArray(),
            "null" to "null".toByteArray(),
            "deep lists" to "[".repeat(1_000_000).toByteArray(),
            "deep lists that end" to ("[".repeat(100_000) + "]".repeat(100_000)).toByteArray(),
            "deep lists after a quote" to ("""["a\\\"",""" + "[".repeat(1_000_000)).toByteArray(),
            "deep objects" to "{\"a\":".repeat(500_000).toByteArray(),
            "half of a character" to """{ "format": "\ud83c" }""".toByteArray(),
        )) {
            files.importFrom { ByteArrayInputStream(bytes) }.join()

            assertEquals(name, DictionaryFilesState(DictionaryImport.Invalid), files.state.value)
            assertEquals(name, listOf("OpenMic"), spellings)
        }
        add("Kaelith")
        assertEquals(listOf("OpenMic", "Kaelith"), spellings)
    }

    /** On the way to the core each one takes six characters, and 8 MB of them ended the app for lack of memory. */
    @Test
    fun `a file with characters that JSON cannot have does not get to the core`() = test {
        for (character in listOf('\u0000', '\u001F')) {
            import("$character".repeat(MOST_BYTES))

            assertEquals(DictionaryFilesState(DictionaryImport.Invalid), files.state.value)
        }
        assertTrue("$calls", "importDictionaryText" !in calls)
        import("\t\r\n$shared")
        assertEquals(3, spellings?.size)
    }

    @Test
    fun `the brackets inside of a text are not levels, also after a quote`() = test {
        val spelling = "\"" + "[{".repeat(200)
        val quoted = JsonPrimitive(spelling)
        import("""{ "format": "openmic-dictionary", "version": 1, "terms": [{ "spelling": $quoted, "heardForms": [], "origin": "manual" }] }""")

        assertEquals(listOf(spelling), spellings)
    }

    @Test
    fun `a file of a newer app is told apart`() = test {
        import("""{ "format": "openmic-dictionary", "version": 2 }""")

        assertEquals(DictionaryFilesState(DictionaryImport.NewerVersion), files.state.value)
    }

    @Test
    fun `a file without an end is given up`() = test {
        var read = 0L
        val endless = object : InputStream() {
            override fun read(): Int = ' '.code.also { read++ }

            override fun read(into: ByteArray, from: Int, length: Int): Int {
                into.fill(' '.code.toByte(), from, from + length)
                read += length
                return length
            }
        }

        files.importFrom { endless }.join()

        assertEquals(DictionaryFilesState(FileOutcome.TooLarge), files.state.value)
        assertTrue("$read bytes", read < 2 * MOST_BYTES)
        assertTrue("importDictionaryText" !in calls)
    }

    @Test
    fun `the largest file is still read`() = test {
        val text = shared.toString()
        import(text + " ".repeat(MOST_BYTES - text.toByteArray().size))
        assertEquals(3, spellings?.size)

        import(text + " ".repeat(MOST_BYTES - text.toByteArray().size + 1))
        assertEquals(FileOutcome.TooLarge, files.state.value.outcome)
    }

    @Test
    fun `a file that Android does not give is told, and only the types go to the log`() = test {
        val failing = object : InputStream() {
            override fun read() = throw IOException("/a/path/Kaelith.json")
        }
        for (open in listOf<() -> InputStream?>({ null }, { throw FileNotFoundException("Kaelith.json") }, { throw SecurityException("Kaelith") }, { failing })) {
            files.importFrom(open).join()

            assertEquals(DictionaryFilesState(FileOutcome.NotOpened), files.state.value)
        }
        assertEquals(4, log.size)
        assertTrue("$log", log.none { "Kaelith" in it })
    }

    @Test
    fun `an import that could not be stored is told, and the list stays`() = test {
        add("OpenMic")
        storage.isFull = true

        import(shared.toString())

        assertEquals(DictionaryFilesState(FileOutcome.NotImported), files.state.value)
        assertEquals(listOf("OpenMic"), spellings)
        assertEquals(listOf("The Dicionário could not be imported: CoreException(java.io.IOException)"), log)
    }

    @Test
    fun `an export that fails is told`() = test {
        val full = object : OutputStream() {
            override fun write(byte: Int) = throw IOException("Kaelith.json")
        }
        // As a file of a cloud, which may only fail at the end.
        val failsAtTheEnd = object : ByteArrayOutputStream() {
            override fun close() = throw IOException("Kaelith.json")
        }
        for (open in listOf<() -> OutputStream?>({ null }, { throw SecurityException("Kaelith") }, { full }, { failsAtTheEnd })) {
            files.exportTo(open).join()

            assertEquals(DictionaryFilesState(FileOutcome.NotExported), files.state.value)
        }
        assertEquals(4, log.size)
        assertTrue("$log", log.none { "Kaelith" in it })
    }

    @Test
    fun `an export that the core cannot give leaves the chosen file as it was`() = test(DAMAGED) {
        var opened = false
        files.exportTo {
            opened = true
            ByteArrayOutputStream()
        }.join()

        assertEquals(DictionaryFilesState(FileOutcome.NotExported), files.state.value)
        assertEquals(false, opened)
    }

    @Test
    fun `while an import runs, the state says so and nothing else begins`() = test {
        val answer = CompletableDeferred<Unit>()
        held["importDictionaryText"] = answer
        val importing = files.importFrom { ByteArrayInputStream(shared.toString().toByteArray()) }
        assertEquals(DictionaryFilesState(running = DictionaryFilesState.Running.IMPORT), files.state.value)
        while ("importDictionaryText" !in calls) yield()

        var opened = 0
        files.importFrom { null.also { opened++ } }.join()
        files.exportTo { null.also { opened++ } }.join()

        assertEquals(0, opened)
        assertEquals(DictionaryFilesState(running = DictionaryFilesState.Running.IMPORT), files.state.value)
        answer.complete(Unit)
        importing.join()
        assertEquals(3, spellings?.size)
    }

    @Test
    fun `the thread of the screen neither opens nor reads the file`() = test {
        val screen = Thread.currentThread()
        val used = mutableSetOf<Thread>()
        files.importFrom {
            used += Thread.currentThread()
            ByteArrayInputStream(shared.toString().toByteArray())
        }.join()
        files.exportTo {
            used += Thread.currentThread()
            ByteArrayOutputStream()
        }.join()
        files.state.first { it.running == null }

        assertTrue("$used", used.isNotEmpty() && screen !in used)
    }

    private suspend fun CoreWithTerms.import(text: String) = files.importFrom { ByteArrayInputStream(text.toByteArray()) }.join()
}
