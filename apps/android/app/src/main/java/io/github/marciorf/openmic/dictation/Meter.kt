package io.github.marciorf.openmic.dictation

import kotlin.math.log10
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * How loud the user is speaking, for the wave of the Widget and to tell a
 * voice from silence. The numbers are those of `level.rs`, of the Windows app.
 */
class Meter(
    /** Whether the app makes its sound when the recording starts, which the microphone may hear. */
    hasSound: Boolean,
) {
    private var heard = 0
    private var sumOfSquares = 0.0

    /** The loudest periods until now, from the loudest on. */
    private val loudest = DoubleArray(VOICE_PERIODS)

    /** The loudest of the periods that may have the sound of the start. They do not count as a voice, which lasts longer. */
    private val setAside = DoubleArray(SOUND_PERIODS)

    /** How many of the next periods may have that sound. */
    private var withSound = if (hasSound) PERIODS_WITH_SOUND else 0

    /** How loud the voice got in all that was heard, in dBFS. */
    val loudnessDb: Int get() = decibels(loudest.last()).roundToInt()

    /** Takes the first [count] samples, and gives the level of each period that they complete, from 0 (silence) to 1 (loud). */
    fun push(samples: ShortArray, count: Int, onLevel: (Float) -> Unit) {
        for (index in 0 until count) {
            val sample = samples[index] / FULL_SCALE
            sumOfSquares += sample * sample
            if (++heard < PERIOD) continue
            val rms = sqrt(sumOfSquares / PERIOD)
            onLevel(level(rms))
            keepIfLoud(rms)
            heard = 0
            sumOfSquares = 0.0
        }
    }

    private fun keepIfLoud(rms: Double) {
        var rest = rms
        if (withSound > 0) {
            withSound--
            // Whichever is left over is not of the sound.
            rest = setAside.swapWithQuieter(rest)
        }
        loudest.swapWithQuieter(rest)
    }

    /** Puts [value] in its place, from the loudest on, and gives the one that no longer fits. */
    private fun DoubleArray.swapWithQuieter(value: Double): Double {
        var rest = value
        for (index in indices) if (rest > this[index]) rest = this[index].also { this[index] = rest }
        return rest
    }

    private companion object {
        /** In samples: the Widget gets 20 levels in a second. */
        const val PERIOD = SAMPLE_RATE / 20

        /** A voice lasts at least this many periods. A click does not, and must not pass for one. */
        const val VOICE_PERIODS = 3

        /** The sound of the start lasts 140 ms, so it is in at most this many periods. */
        const val SOUND_PERIODS = 4

        /** The microphone hears the sound this early in the recording, in periods. */
        const val PERIODS_WITH_SOUND = 10

        /** In dBFS, and only for the wave: a quiet room is about the first, and a voice near the microphone about the second. */
        const val SILENCE_DB = -55.0
        const val LOUD_DB = -15.0

        const val FULL_SCALE = 32_768.0

        /** The ear hears ratios, so the scale is in decibels. */
        fun level(rms: Double): Float = ((decibels(rms) - SILENCE_DB) / (LOUD_DB - SILENCE_DB)).coerceIn(0.0, 1.0).toFloat()

        fun decibels(rms: Double): Double = 20 * log10(maxOf(rms, 1e-10))
    }
}
