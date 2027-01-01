package io.github.marciorf.openmic.settings

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.marciorf.openmic.dictionary.DictionaryFiles

/**
 * Asks the user for the file of an export or of an import, in the picker of
 * Android, which needs no permission. Make it with the [activity], which Android
 * may destroy while the picker is open: the answer goes to the new one.
 */
class DictionaryPicker(private val activity: ComponentActivity) {
    /** The file waits here, because the answer comes before the screen is connected to the service again. */
    private var chosen by mutableStateOf<Chosen?>(null)

    /** So that two quick touches do not open two. */
    private var isOpen = false

    private val forExport = activity.registerForActivityResult(CreateDocument("application/json")) { onAnswer(it, isExport = true) }
    private val forImport = activity.registerForActivityResult(OpenDocument()) { onAnswer(it, isExport = false) }

    fun export(name: String) = open(forExport, name, isExport = true)

    /** Of any type: other apps give a `.json` types of their own. */
    fun import() = open(forImport, arrayOf("*/*"), isExport = false)

    private fun <I> open(picker: ActivityResultLauncher<I>, input: I, isExport: Boolean) {
        if (isOpen) return
        isOpen = true
        try {
            picker.launch(input)
        } catch (_: ActivityNotFoundException) {
            isOpen = false
            chosen = Chosen(null, isExport)
        }
    }

    /** Without a [file], the user gave up. */
    private fun onAnswer(file: Uri?, isExport: Boolean) {
        isOpen = false
        if (file != null) chosen = Chosen(file, isExport)
    }

    /** Gives the chosen file to [files], once there is one. */
    @Composable
    fun GiveTo(files: DictionaryFiles?) {
        LaunchedEffect(files, chosen) {
            val (file, isExport) = chosen ?: return@LaunchedEffect
            if (files == null) return@LaunchedEffect
            chosen = null
            // The activity may be gone before the file is read.
            val resolver = activity.applicationContext.contentResolver
            if (isExport) {
                // With "w" alone, the end of a longer file could stay.
                files.exportTo { file?.let { resolver.openOutputStream(it, "wt") } }
            } else {
                files.importFrom { file?.let(resolver::openInputStream) }
            }
        }
    }

    /** The [file] is null if this Android has no picker. */
    private data class Chosen(val file: Uri?, val isExport: Boolean)
}
