package io.github.marciorf.openmic.core

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/** The file always has either the old content or the new one, whole. It makes the folder if needed. */
fun File.replaceWith(content: ByteArray) {
    parentFile?.mkdirs()
    val temporary = File(parentFile, "$name.tmp")
    temporary.outputStream().use {
        it.write(content)
        it.fd.sync()
    }
    Files.move(temporary.toPath(), toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
}
