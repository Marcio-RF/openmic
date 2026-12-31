package io.github.marciorf.openmic.dictation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as `level.rs` and `sounds.rs`, of the Windows app. */
class MeterTest {
    @Test
    fun `there are twenty levels in a second, whatever the size of the pieces`() {
        val levels = mutableListOf<Float>()
        val meter = Meter(hasSound = false)

        repeat(100) { meter.push(ShortArray(200) { 3_000 }, 160, levels::add) }

        assertEquals(20, levels.size)
    }

    @Test
    fun `a voice moves the level between silence and loud`() {
        // The one of 583 is at -35 dBFS, halfway.
        for ((amplitude, expected) in listOf(0 to 0f, 33 to 0f, 583 to 0.5f, 16_000 to 1f)) {
            val levels = mutableListOf<Float>()

            Meter(hasSound = false).push(period(amplitude), PERIOD, levels::add)

            assertEquals("$amplitude", expected, levels.single(), 0.01f)
        }
    }

    @Test
    fun `the loudness is that of the voice, and not of the silence around it nor of a click`() {
        val quiet = List(40) { QUIET }

        assertEquals(-60, loudness(quiet))
        assertEquals(-40, loudness(quiet + List(3) { LOW_VOICE } + quiet))
        // It is not all in one piece, nor always as loud.
        assertEquals(-40, loudness(listOf(LOW_VOICE, QUIET, 3_277, QUIET, LOW_VOICE)))
        assertEquals(-60, loudness(quiet + List(2) { 16_000 } + quiet))
        assertTrue(loudness(List(40) { 0 }) <= -100)
        assertTrue(loudness(emptyList()) <= -100)
    }

    @Test
    fun `the sound of the start is no voice, but a short word near it is`() {
        val quiet = List(40) { QUIET }
        for (sound in Sound.entries) {
            assertTrue(loudnessWith(sound, afterMs = 100, hasSound = false) > -40)
        }
        for (afterMs in listOf(0, 25, 90, 140, 300)) {
            assertTrue("$afterMs", loudnessWith(Sound.RECORDING_STARTED, afterMs, hasSound = true) < -100)
        }
        // A word of 350 ms, said while the sound plays.
        assertEquals(-40, loudness(quiet.take(1) + List(7) { LOW_VOICE } + quiet, hasSound = true))
        // One of 150 ms, after it.
        assertEquals(-40, loudness(List(4) { 3_277 } + quiet.take(6) + List(3) { LOW_VOICE } + quiet, hasSound = true))
    }

    @Test
    fun `the periods of a voice are those at -36 dBFS or more, without the last 8, of the touch that ends the recording`() {
        val touch = List(8) { 3_277 }

        assertEquals(0, voicePeriods(emptyList()))
        assertEquals(0, voicePeriods(List(100) { QUIET } + touch))
        assertEquals(1, voicePeriods(List(100) { QUIET } + 3_277 + touch))
        assertEquals(0, voicePeriods(touch))
        assertEquals(25, voicePeriods(List(25) { 520 } + List(8) { QUIET }))
        // At -37 dBFS.
        assertEquals(0, voicePeriods(List(25) { 463 } + List(8) { QUIET }))
        // They are not all together.
        assertEquals(20, voicePeriods(List(20) { listOf(520, QUIET) }.flatten() + touch))
    }

    @Test
    fun `the sound of the start is not in the periods of a voice, but what is said around it is`() {
        val quiet = List(20) { QUIET }

        assertEquals(0, voicePeriods(List(4) { 3_277 } + quiet, hasSound = true))
        assertEquals(4, voicePeriods(List(4) { 3_277 } + quiet, hasSound = false))
        assertEquals(6, voicePeriods(List(10) { 3_277 } + quiet, hasSound = true))
        // The microphone no longer hears the sound.
        assertEquals(4, voicePeriods(List(10) { QUIET } + List(4) { 3_277 } + quiet, hasSound = true))
    }

    @Test
    fun `each sound is short, quiet, begins and ends in silence, and is not the other one`() {
        for (sound in Sound.entries) {
            val samples = sound.samples(16_000)
            assertTrue("${samples.size}", samples.size in 1_600..3_200)
            assertTrue("${samples.max()}", samples.max() in 3_000..6_000)
            assertEquals(0f, samples.first().toFloat(), 50f)
            assertEquals(0f, samples.last().toFloat(), 50f)
        }
        assertTrue(!Sound.RECORDING_STARTED.samples(16_000).contentEquals(Sound.RECORDING_FINISHED.samples(16_000)))
    }

    /** With one period of each amplitude. */
    private fun loudness(amplitudes: List<Int>, hasSound: Boolean = false): Int {
        val meter = Meter(hasSound)
        for (amplitude in amplitudes) meter.push(period(amplitude), PERIOD) {}
        return meter.loudnessDb
    }

    /** With one period of each amplitude. */
    private fun voicePeriods(amplitudes: List<Int>, hasSound: Boolean = false): Int {
        val meter = Meter(hasSound)
        for (amplitude in amplitudes) meter.push(period(amplitude), PERIOD) {}
        return meter.voicePeriods
    }

    private fun loudnessWith(sound: Sound, afterMs: Int, hasSound: Boolean): Int {
        val heard = ShortArray(SAMPLE_RATE * afterMs / 1_000) + sound.samples(SAMPLE_RATE) + ShortArray(SAMPLE_RATE)
        return Meter(hasSound).also { it.push(heard, heard.size) {} }.loudnessDb
    }

    private fun period(amplitude: Int) = ShortArray(PERIOD) { (if (it % 2 == 0) amplitude else -amplitude).toShort() }

    private companion object {
        /** A twentieth of a second. */
        const val PERIOD = 800

        /** At -60 dBFS, as the noise of a quiet room. */
        const val QUIET = 33

        /** At -40 dBFS. */
        const val LOW_VOICE = 328
    }
}
