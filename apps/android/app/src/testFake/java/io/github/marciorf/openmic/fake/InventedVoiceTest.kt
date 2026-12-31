package io.github.marciorf.openmic.fake

import io.github.marciorf.openmic.dictation.Capture
import io.github.marciorf.openmic.dictation.Meter
import io.github.marciorf.openmic.dictation.Microphone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InventedVoiceTest {
    private var closed = false

    /** As that of the emulator: it hears nothing, and gives some of the samples that were asked for. */
    private val silent = Microphone {
        object : Capture {
            override fun read(samples: ShortArray) = 700.also { samples.fill(0) }
            override fun stop() = Unit
            override fun close() {
                closed = true
            }
        }
    }

    @Test
    fun `one second of it is not taken for a silence nor for a whisper`() {
        val meter = Meter(hasSound = false)

        InventedVoice(silent).open().use { capture ->
            val samples = ShortArray(800)
            repeat(16_000 / 700 + 1) { meter.push(samples, capture.read(samples)) {} }
        }

        assertTrue("${meter.loudnessDb} dB", meter.loudnessDb in -30..-6)
        assertTrue("${meter.voicePeriods}", meter.voicePeriods >= 3)
    }

    @Test
    fun `it takes the time of the microphone, and closes it`() {
        InventedVoice(silent).open().use { assertEquals(700, it.read(ShortArray(800))) }

        assertTrue(closed)
    }
}
