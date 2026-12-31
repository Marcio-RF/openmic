package io.github.marciorf.openmic.groqkey

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Gives [use] the [saved] key, or a new one if there is none. What was encrypted
 * with the one before can never be read again, so it only gives its place when
 * the error says that it [isLost]: then it would refuse every save from now on.
 */
internal fun <K : Any, R> withKey(
    saved: () -> K?,
    make: () -> K,
    isLost: (GeneralSecurityException) -> Boolean,
    use: (K) -> R,
): R = try {
    use(saved() ?: make())
} catch (error: GeneralSecurityException) {
    if (!isLost(error)) throw error
    use(make())
}

/** AES-GCM with a key of the Android Keystore. The result starts with the IV, which the Keystore makes. */
class KeystoreCipher : KeyCipher {
    override fun encrypt(plain: ByteArray): ByteArray = withKey(::savedKey, ::newKey, ::isLost) { encrypt(plain, it) }

    override fun decrypt(encrypted: ByteArray): ByteArray {
        val key = savedKey() ?: throw GeneralSecurityException("The Keystore has no key")
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, encrypted, 0, IV_BYTES))
        return cipher.doFinal(encrypted, IV_BYTES, encrypted.size - IV_BYTES)
    }

    private fun isLost(error: GeneralSecurityException) = error is UnrecoverableKeyException || error is KeyPermanentlyInvalidatedException

    private fun encrypt(plain: ByteArray, key: SecretKey): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        return cipher.iv + cipher.doFinal(plain)
    }

    private fun savedKey(): SecretKey? =
        KeyStore.getInstance(KEYSTORE).apply { load(null) }.getKey(ALIAS, null) as SecretKey?

    /** Replaces the one from before. */
    private fun newKey(): SecretKey {
        val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        val spec = KeyGenParameterSpec.Builder(ALIAS, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "groq-api-key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
