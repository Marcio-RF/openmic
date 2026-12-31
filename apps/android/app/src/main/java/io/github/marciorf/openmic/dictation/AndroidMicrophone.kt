package io.github.marciorf.openmic.dictation

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.io.IOException

/** The microphone of the device. Android converts what it hears to [SAMPLE_RATE]. */
class AndroidMicrophone : Microphone {
    // Without the permission it throws, as with any other failure.
    @SuppressLint("MissingPermission")
    override fun open(): Capture {
        val smallest = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL, ENCODING)
        // The recorder writes to a file between two reads, and may be late.
        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            SAMPLE_RATE,
            CHANNEL,
            ENCODING,
            maxOf(smallest, SAMPLE_RATE * Short.SIZE_BYTES),
        )
        try {
            if (record.state != AudioRecord.STATE_INITIALIZED) throw IOException("The microphone was not initialized")
            record.startRecording()
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IOException("The microphone did not start")
        } catch (error: Exception) {
            record.release()
            throw error
        }
        return object : Capture {
            override fun read(samples: ShortArray): Int {
                val count = record.read(samples, 0, samples.size)
                if (count < 0) throw IOException("The microphone stopped with the code $count")
                return count
            }

            override fun stop() = record.stop()

            override fun close() = record.release()
        }
    }

    private companion object {
        const val CHANNEL = AudioFormat.CHANNEL_IN_MONO
        const val ENCODING = AudioFormat.ENCODING_PCM_16BIT
    }
}
