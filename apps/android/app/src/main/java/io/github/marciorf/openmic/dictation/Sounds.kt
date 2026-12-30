package io.github.marciorf.openmic.dictation

import kotlin.math.PI
import kotlin.math.sin
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Of the recording. */
enum class Sound { RECORDING_STARTED, RECORDING_FINISHED }

/** Whether the user wants them, in the answer of the operation `settings` of the core. */
fun soundsIn(settings: JsonElement): Boolean = settings.jsonObject.getValue("sounds").jsonPrimitive.boolean

/** Made here, with the notes of `sounds.rs`, so there is no audio file in the app. One channel, 16 bits. */
fun Sound.samples(sampleRate: Int): ShortArray = when (this) {
    Sound.RECORDING_STARTED -> tone(LOW, sampleRate) + tone(HIGH, sampleRate)
    Sound.RECORDING_FINISHED -> tone(HIGH, sampleRate) + tone(LOW, sampleRate)
}

/** It begins and ends in silence, so that it does not click. */
private fun tone(frequency: Double, sampleRate: Int): ShortArray {
    val count = (NOTE_SECONDS * sampleRate).toInt()
    return ShortArray(count) {
        val fade = sin(PI * it / count)
        (VOLUME * fade * sin(2 * PI * frequency * it / sampleRate) * Short.MAX_VALUE).toInt().toShort()
    }
}

private const val NOTE_SECONDS = 0.07

/** Of the full scale. The microphone may hear it, so it is quiet. */
private const val VOLUME = 0.15

/** In Hz: E5 and A5. */
private const val LOW = 659.3
private const val HIGH = 880.0
