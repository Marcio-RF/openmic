package io.github.marciorf.openmic.dictation

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import io.github.marciorf.openmic.core.kinds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Plays the sounds of a Ditado as the sounds of the system, so a device in
 * silent mode stays silent. If Android does not play one, it is only not heard.
 */
class AndroidSounds(private val scope: CoroutineScope, private val log: (String) -> Unit) {
    /** Returns at once: Android may take long to begin a sound. */
    fun play(sound: Sound) {
        scope.launch(Dispatchers.IO) {
            try {
                play(sound.samples(SOUND_RATE))
            } catch (error: RuntimeException) {
                log("A sound did not play: ${error.kinds()}")
            }
        }
    }

    private suspend fun play(samples: ShortArray) {
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setSampleRate(SOUND_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(samples.size * Short.SIZE_BYTES)
            .build()
        try {
            track.write(samples, 0, samples.size)
            track.play()
            // It does not say when a sound ended, and to release it would cut it.
            delay(1_000)
        } finally {
            track.release()
        }
    }

    private companion object {
        const val SOUND_RATE = 44_100
    }
}
