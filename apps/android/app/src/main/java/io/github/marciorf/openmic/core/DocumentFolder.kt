package io.github.marciorf.openmic.core

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/** The storage port of the core: one JSON file for each document. */
class DocumentFolder(private val folder: File) : StoragePort {
    private val access = Mutex()

    override suspend fun read(name: String): JsonElement = withFile(name) { file ->
        if (file.exists()) Json.parseToJsonElement(file.readText()) else JsonNull
    }

    override suspend fun write(name: String, document: JsonElement) = withFile(name) { file ->
        folder.mkdirs()
        // The document is always either the old one or the new one, whole.
        val temporary = File(folder, "$name.json.tmp")
        temporary.outputStream().use {
            it.write(document.toString().toByteArray())
            it.fd.sync()
        }
        Files.move(temporary.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        Unit
    }

    private suspend fun <T> withFile(name: String, use: (File) -> T): T {
        require(NAME.matches(name)) { "Not a document name: $name" }
        return access.withLock {
            withContext(Dispatchers.IO) { use(File(folder, "$name.json")) }
        }
    }

    private companion object {
        val NAME = Regex("[A-Za-z0-9-]+")
    }
}
