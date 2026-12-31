package io.github.marciorf.openmic.groqkey

import java.io.File
import java.security.GeneralSecurityException
import javax.crypto.AEADBadTagException
import kotlin.experimental.xor
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class KeyVaultTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val file get() = File(folder.root, "vault/groq-key")
    private val logged = mutableListOf<String>()

    @Test
    fun `there is no key before the first save`() = runBlocking {
        assertNull(vault().read())
    }

    @Test
    fun `a saved key is there for the next start of the app`() = runBlocking {
        vault().save(key(FAKE_KEY))

        assertEquals("Bearer $FAKE_KEY", vault().read()?.authorization)
    }

    @Test
    fun `a new key replaces the old one`() = runBlocking {
        val vault = vault()
        vault.save(key(FAKE_KEY))
        vault.save(key("another-made-up-key-for-tests-1234"))

        assertEquals("1234", vault.read()?.last4)
    }

    @Test
    fun `the files only have the key encrypted`() = runBlocking {
        vault().save(key(FAKE_KEY))

        val files = folder.root.walk().filter(File::isFile).toList()
        assertEquals(listOf(file), files)
        assertFalse(FAKE_KEY in file.readText(Charsets.ISO_8859_1))
    }

    @Test
    fun `a key that cannot be decrypted is a failure, and not the lack of a key`() = runBlocking {
        vault().save(key(FAKE_KEY))

        val failure = failure { vault(BrokenCipher).read() }

        assertTrue("$failure", failure is VaultException)
    }

    @Test
    fun `a save that fails keeps the old key`() = runBlocking {
        vault().save(key(FAKE_KEY))

        val failure = failure { vault(BrokenCipher).save(key("another-made-up-key-for-tests-1234")) }

        assertTrue("$failure", failure is VaultException)
        assertEquals("WXYZ", vault().read()?.last4)
    }

    @Test
    fun `a file that cannot be written is a failure`() = runBlocking {
        file.parentFile!!.writeText("not a folder")

        val failure = failure { vault().save(key(FAKE_KEY)) }

        assertTrue("$failure", failure is VaultException)
    }

    @Test
    fun `a failure says what failed, in the log too, without the key`() = runBlocking {
        vault().save(key(FAKE_KEY))

        val failures = listOf(
            failure { vault(BrokenCipher).read() },
            failure { vault(BrokenCipher).save(key(FAKE_KEY)) },
        )

        assertEquals(2, logged.size)
        for (text in logged + failures.map { it!!.stackTraceToString() }) {
            assertTrue(text, "AEADBadTagException" in text)
            assertFalse(text, FAKE_KEY in text)
        }
    }

    @Test
    fun `a text that cannot be a key counts as no key`() = runBlocking {
        file.parentFile!!.mkdirs()
        file.writeBytes(FakeCipher.encrypt("short".toByteArray()))

        assertNull(vault().read())
    }

    private fun vault(cipher: KeyCipher = FakeCipher) = KeyVault(file, cipher, logged::add)

    private fun key(text: String) = GroqKey.parse(text)!!

    private suspend fun failure(action: suspend () -> Unit) = runCatching { action() }.exceptionOrNull()
}

/** In place of the Android Keystore, which only exists on a device. */
object FakeCipher : KeyCipher {
    override fun encrypt(plain: ByteArray) = ByteArray(plain.size) { plain[it] xor 0x55 }

    override fun decrypt(encrypted: ByteArray) = encrypt(encrypted)
}

/** Its message has the key, as that of a careless provider could. */
object BrokenCipher : KeyCipher {
    override fun encrypt(plain: ByteArray): ByteArray = fail()

    override fun decrypt(encrypted: ByteArray): ByteArray = fail()

    private fun fail(): Nothing = throw GeneralSecurityException(FAKE_KEY, AEADBadTagException(FAKE_KEY))
}
