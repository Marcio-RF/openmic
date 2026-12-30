package io.github.marciorf.openmic.dictation

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Writes a new WAV with [SAMPLE_RATE], 16 bits and one channel. It is only valid after it is closed. */
class WavFile(file: File) : AutoCloseable {
    private val output = RandomAccessFile(file, "rw")

    var samples = 0L
        private set

    init {
        output.write(header())
    }

    /** The first [count] of [samples]. */
    fun write(samples: ShortArray, count: Int) {
        val bytes = littleEndian(count * Short.SIZE_BYTES)
        bytes.asShortBuffer().put(samples, 0, count)
        output.write(bytes.array())
        this.samples += count
    }

    override fun close() = output.use {
        // Now that the lengths are known.
        it.seek(0)
        it.write(header())
    }

    private fun header(): ByteArray {
        val length = (samples * Short.SIZE_BYTES).toInt()
        return littleEndian(HEADER)
            .put("RIFF".toByteArray()).putInt(HEADER - 8 + length)
            .put("WAVE".toByteArray())
            .put("fmt ".toByteArray()).putInt(16)
            // PCM, and one channel.
            .putShort(1).putShort(1)
            .putInt(SAMPLE_RATE).putInt(SAMPLE_RATE * Short.SIZE_BYTES)
            .putShort(Short.SIZE_BYTES.toShort()).putShort(Short.SIZE_BITS.toShort())
            .put("data".toByteArray()).putInt(length)
            .array()
    }

    private fun littleEndian(size: Int) = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN)

    private companion object {
        const val HEADER = 44
    }
}
