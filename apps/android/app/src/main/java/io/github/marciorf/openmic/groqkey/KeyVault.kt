package io.github.marciorf.openmic.groqkey

import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.core.replaceWith
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Encrypts with a key that never leaves the system. Each function throws when the system fails. */
interface KeyCipher {
    fun encrypt(plain: ByteArray): ByteArray

    fun decrypt(encrypted: ByteArray): ByteArray
}

/** Android did not read or save the key. It never has a part of the key. */
class VaultException(message: String) : Exception(message)

/**
 * The Chave Groq of the user, encrypted, in a [file] of its own. Only the HTTP
 * adapter and [GroqKeySettings], for the last 4 characters, [read] the key.
 */
class KeyVault(private val file: File, private val cipher: KeyCipher, private val log: (String) -> Unit) {
    private val access = Mutex()

    /** Null when there is no key. What cannot be a key counts as none. */
    suspend fun read(): GroqKey? = access("read") {
        if (file.exists()) GroqKey.parse(cipher.decrypt(file.readBytes()).decodeToString()) else null
    }

    /** For who does not need the key itself. */
    suspend fun hasKey(): Boolean = read() != null

    /**
     * When it fails, the key from before stays. Only if the system had lost what
     * decrypts it is it of no use, and it already was before the save.
     */
    suspend fun save(key: GroqKey) = access("saved") {
        file.replaceWith(cipher.encrypt(key.toBytes()))
    }

    private suspend fun <T> access(done: String, action: () -> T): T = access.withLock {
        withContext(Dispatchers.IO) {
            try {
                action()
            } catch (error: Exception) {
                // Only the types: a message could quote the key.
                val message = "The Groq key could not be $done: ${error.kinds()}"
                log(message)
                throw VaultException(message)
            }
        }
    }
}
