package io.github.marciorf.openmic.fake

import io.github.marciorf.openmic.dictation.Capture
import io.github.marciorf.openmic.dictation.Microphone
import io.github.marciorf.openmic.dictation.SAMPLE_RATE
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/**
 * A tone that gets louder and quieter, in the place of what the [microphone]
 * hears. That of the emulator only gives silence, of which the app makes no
 * text. The microphone still opens, and gives the time.
 */
class InventedVoice(private val microphone: Microphone) : Microphone {
    override fun open(): Capture {
        val capture = microphone.open()
        return object : Capture by capture {
            private var heard = 0L

            override fun read(samples: ShortArray): Int {
                val count = capture.read(samples)
                for (index in 0 until count) {
                    val seconds = heard++ / SAMPLE_RATE.toDouble()
                    val loudness = 9_000 * abs(sin(3 * seconds))
                    samples[index] = (loudness * sin(2 * PI * 200 * seconds)).toInt().toShort()
                }
                return count
            }
        }
    }
}
