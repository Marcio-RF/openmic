package io.github.marciorf.openmic.dictionary

import androidx.annotation.MainThread
import io.github.marciorf.openmic.core.CallCore
import io.github.marciorf.openmic.core.coreJson
import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.dictionary.DictionaryFilesState.Running
import io.github.marciorf.openmic.dictionary.DictionaryFilesState.Running.EXPORT
import io.github.marciorf.openmic.dictionary.DictionaryFilesState.Running.IMPORT
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.io.OutputStream
import java.nio.charset.CharacterCodingException
import kotlin.time.measureTimedValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/** How the last export or import ended. */
sealed interface FileOutcome {
    data object Exported : FileOutcome

    data object NotExported : FileOutcome

    /** Android did not give the file. */
    data object NotOpened : FileOutcome

    /** It is far larger than any Dicionário. */
    data object TooLarge : FileOutcome

    /** The Dicionário could not be read or stored. */
    data object NotImported : FileOutcome
}

/** `DictionaryImport` in `packages/core/src/dictionary-file.ts`, without the Termos. */
@Serializable
sealed interface DictionaryImport : FileOutcome {
    @Serializable
    @SerialName("imported")
    data class Imported(
        /** How many Termos are new. */
        val added: Int,
        /** How many were already there, and got Formas ouvidas. */
        val joined: Int,
        /** How many were already there, and got nothing. */
        val unchanged: Int,
        val refused: List<ImportRefusal>,
    ) : DictionaryImport

    @Serializable
    @SerialName("invalid")
    data object Invalid : DictionaryImport

    @Serializable
    @SerialName("newer-version")
    data object NewerVersion : DictionaryImport
}

/** What of a valid file did not go in. */
@Serializable
data class ImportRefusal(
    /** Of the Termo that was refused, or that is left without the Forma ouvida. */
    val spelling: String,
    val refusal: TermRefusal,
)

data class DictionaryFilesState(
    val outcome: FileOutcome? = null,
    /** While there is one, no other begins. */
    val running: Running? = null,
) {
    enum class Running { EXPORT, IMPORT }
}

/** The export and the import of the Dicionário, with a file that the user has already chosen. */
@MainThread
class DictionaryFiles(
    private val scope: CoroutineScope,
    private val call: CallCore,
    /** It has to show what an import brought. */
    private val termList: TermList,
    private val log: (String) -> Unit,
) {
    private val current = MutableStateFlow(DictionaryFilesState())
    val state: StateFlow<DictionaryFilesState> = current.asStateFlow()

    /**
     * [open] empties the file, and gives null if it cannot. A failure in the
     * middle of the writing leaves a file that is not whole.
     */
    fun exportTo(open: () -> OutputStream?): Job = alone(EXPORT, FileOutcome.NotExported, "exported") {
        // Before the file is opened: if the core fails, the file stays as it was.
        val file = call("exportDictionary", JsonNull)
        withContext(Dispatchers.IO) {
            val text = forPeople.encodeToString(file) + "\n"
            checkNotNull(open()) { "Android did not open the file" }.use { it.write(text.toByteArray()) }
        }
        FileOutcome.Exported
    }

    /** [open] gives null if the file cannot be read. */
    fun importFrom(open: () -> InputStream?): Job = alone(IMPORT, FileOutcome.NotImported, "imported") {
        when (val file = withContext(Dispatchers.IO) { read(open) }) {
            is Opened.Not -> file.outcome
            is Opened.Text -> importText(file.text)
        }
    }

    private suspend fun importText(text: String): DictionaryImport {
        val (answer, took) = measureTimedValue { call("importDictionaryText", JsonPrimitive(text)) }
        // Not in the thread of the screen: the answer also has all the Termos.
        val result: DictionaryImport = withContext(Dispatchers.Default) { coreJson.decodeFromJsonElement(answer) }
        if (result is DictionaryImport.Imported) {
            val (added, joined, unchanged, refused) = result
            log(
                "Dicionário imported in ${took.inWholeMilliseconds} ms: " +
                    "$added new, $joined joined, $unchanged unchanged, ${refused.size} left out",
            )
            termList.reload().join()
        }
        return result
    }

    private fun read(open: () -> InputStream?): Opened {
        val bytes = try {
            val stream = open() ?: throw FileNotFoundException()
            stream.use { it.readUpTo(MOST_BYTES + 1) }
        } catch (error: Exception) {
            log("The file of the Dicionário could not be opened: ${error.kinds()}")
            return Opened.Not(FileOutcome.NotOpened)
        }
        if (bytes.size > MOST_BYTES) return Opened.Not(FileOutcome.TooLarge)
        val text = try {
            bytes.decodeToString(throwOnInvalidSequence = true)
        } catch (_: CharacterCodingException) {
            return Opened.Not(DictionaryImport.Invalid)
        }
        if (hasControls(text) || isTooDeep(text)) return Opened.Not(DictionaryImport.Invalid)
        // Some editors leave it at the start.
        return Opened.Text(text.removePrefix("\uFEFF"))
    }

    private sealed interface Opened {
        class Text(val text: String) : Opened

        class Not(val outcome: FileOutcome) : Opened
    }

    /** One at a time. The [done] is for the log. */
    private fun alone(running: Running, ifFailed: FileOutcome, done: String, action: suspend () -> FileOutcome): Job {
        if (state.value.running != null) return Job().apply { complete() }
        current.value = DictionaryFilesState(running = running)
        return scope.launch {
            val outcome = try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("The Dicionário could not be $done: ${error.kinds()}")
                ifFailed
            }
            current.value = DictionaryFilesState(outcome)
        }
    }

    internal companion object {
        /**
         * The Dicionário has no limit, so this is only for a file of something
         * else. A quarter of that of Windows, because all of it goes through the
         * memory of the app some times: a file of 7.8 MB, with 36,000 Termos,
         * came in on an emulator that gives 192 MB to an app.
         */
        const val MOST_BYTES = 8_000_000

        @OptIn(ExperimentalSerializationApi::class)
        private val forPeople = Json {
            prettyPrint = true
            prettyPrintIndent = "  "
        }
    }
}

/** Until the end, or up to [most] bytes: the file may have no end. */
private fun InputStream.readUpTo(most: Int): ByteArray {
    val read = ByteArrayOutputStream()
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (read.size() < most) {
        val count = read(buffer, 0, minOf(buffer.size, most - read.size()))
        if (count < 0) break
        read.write(buffer, 0, count)
    }
    return read.toByteArray()
}

/**
 * Whether the text has control characters that JSON never has. Each one takes six
 * characters on the way to the core: a file of 7.9 MB with nothing else ended the
 * whole app, which had no memory for it.
 */
private fun hasControls(json: String): Boolean = json.any { it < ' ' && it !in "\t\n\r" }

/**
 * Whether the text has too many lists and objects inside of each other for JSON
 * that a person would keep. The JSON of QuickJS has no limit for them: a file
 * with 100,000 `[` ends the whole app. This limit is that of the Windows app.
 */
private fun isTooDeep(json: String): Boolean {
    var depth = 0
    var inText = false
    var index = 0
    while (index < json.length) {
        when (json[index]) {
            '"' -> inText = !inText
            // What comes after it does not end the text.
            '\\' -> if (inText) index++
            '[', '{' -> if (!inText && ++depth > MOST_LEVELS) return true
            ']', '}' -> if (!inText) depth--
        }
        index++
    }
    return false
}

private const val MOST_LEVELS = 128
