package io.github.marciorf.openmic.core

import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DocumentFolderTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val folder get() = File(temporary.root, "documents")

    @Test
    fun `a document that was never written is null`() = runBlocking {
        assertEquals(JsonNull, DocumentFolder(folder).read("list"))
    }

    @Test
    fun `the last write of a document is read after the app starts again`() = runBlocking {
        DocumentFolder(folder).write("list", document("first"))
        DocumentFolder(folder).write("list", document("ação"))
        DocumentFolder(folder).write("other", document("other"))

        assertEquals(document("ação"), DocumentFolder(folder).read("list"))
    }

    @Test
    fun `a name that would leave the folder is refused`() {
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { DocumentFolder(folder).write("../list", document("x")) }
        }
    }

    @Test
    fun `a damaged document is an error and not an absent document`() {
        folder.mkdirs()
        File(folder, "list.json").writeText("{\"version\":")

        assertThrows(Exception::class.java) { runBlocking { DocumentFolder(folder).read("list") } }
    }

    private fun document(text: String) = JsonObject(mapOf("text" to JsonPrimitive(text)))
}
