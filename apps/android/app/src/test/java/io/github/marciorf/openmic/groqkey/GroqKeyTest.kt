package io.github.marciorf.openmic.groqkey

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Made up, and clearly not a key. */
const val FAKE_KEY = "not-a-real-key-made-up-for-tests-WXYZ"

class GroqKeyTest {
    @Test
    fun `the spaces around what the user pasted are not part of the key`() {
        val key = GroqKey.parse("  $FAKE_KEY\n")!!

        assertEquals("Bearer $FAKE_KEY", key.authorization)
        assertEquals("WXYZ", key.last4)
    }

    @Test
    fun `what cannot be a key is refused`() {
        val malformed = listOf(
            "",
            "   ",
            "WXYZ",
            "x".repeat(19),
            "x".repeat(513),
            "two words that are not a key at all",
            "line-one-of-the-text\nline-two-of-the-text",
            "chave-inválida-com-acentuação",
        )

        for (text in malformed) assertNull(text, GroqKey.parse(text))
    }

    @Test
    fun `the shortest and the longest that can be a key are accepted`() {
        for (length in listOf(20, 512)) assertEquals("xxxx", GroqKey.parse("x".repeat(length))?.last4)
    }

    @Test
    fun `the key does not show when it becomes a text`() {
        val text = "${GroqKey.parse(FAKE_KEY)}"

        assertFalse(text, FAKE_KEY in text || "WXYZ" in text)
    }

    @Test
    fun `the key is hidden in a text that came from outside`() {
        assertEquals("a [key] b [key]", GroqKey.parse(FAKE_KEY)!!.redact("a $FAKE_KEY b $FAKE_KEY"))
    }
}
