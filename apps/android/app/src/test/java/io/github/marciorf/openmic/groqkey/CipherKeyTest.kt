package io.github.marciorf.openmic.groqkey

import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import java.security.KeyStoreException
import java.security.ProviderException
import java.security.UnrecoverableKeyException
import org.junit.Assert.assertEquals
import org.junit.Test

/** When the Keystore gets a new key, which makes the saved Chave Groq unreadable for good. */
class CipherKeyTest {
    private var timesMade = 0

    /** `KeystoreCipher` has the list of the real ones, which are of Android. */
    private class LostKeyException : GeneralSecurityException()

    @Test
    fun `the key that is there is used, and one is made if there is none`() {
        assertEquals("used old", encrypt(saved = { "old" }))
        assertEquals(0, timesMade)
        assertEquals("used new", encrypt(saved = { null }))
        assertEquals(1, timesMade)
    }

    @Test
    fun `a failure that may pass is a failure, and leaves the key as it is`() {
        for (error in listOf(KeyStoreException(), InvalidKeyException(), UnrecoverableKeyException(), ProviderException())) {
            assertEquals(error, runCatching { encrypt(saved = { throw error }) }.exceptionOrNull())
            assertEquals(error, runCatching { encrypt(saved = { "old" }) { throw error } }.exceptionOrNull())
        }
        assertEquals(0, timesMade)
    }

    @Test
    fun `a key that the Keystore lost gives its place to a new one, or no save would ever work again`() {
        assertEquals("used new", encrypt(saved = { throw LostKeyException() }))
        assertEquals("used new", encrypt(saved = { "old" }) { if (it == "old") throw LostKeyException() else "used $it" })
        assertEquals(2, timesMade)
    }

    @Test
    fun `a new key that does not work either is a failure`() {
        val error = LostKeyException()
        assertEquals(error, runCatching { encrypt(saved = { null }) { throw error } }.exceptionOrNull())
    }

    private fun encrypt(saved: () -> String?, use: (String) -> String = { "used $it" }) = withKey(
        saved,
        make = {
            timesMade++
            "new"
        },
        isLost = { it is LostKeyException },
        use,
    )
}
