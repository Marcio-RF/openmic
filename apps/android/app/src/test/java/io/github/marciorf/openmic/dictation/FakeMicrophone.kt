package io.github.marciorf.openmic.dictation

import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred

/** Hears [heard], and then silence or a failure. */
class FakeMicrophone(private val heard: ShortArray = ShortArray(0), private val breaksWith: Exception? = null) : Microphone {
    private val open = AtomicInteger()
    val isOpen get() = open.get() > 0

    @Volatile
    var timesOpened = 0
        private set

    /** Completes when the app has read all of [heard], and no silence yet. */
    val allHeard = CompletableDeferred<Unit>()

    override fun open(): Capture {
        open.incrementAndGet()
        timesOpened++
        return object : Capture {
            private var next = 0

            override fun read(samples: ShortArray): Int {
                val count = minOf(samples.size, heard.size - next)
                if (count > 0) {
                    heard.copyInto(samples, 0, next, next + count)
                    next += count
                }
                if (next == heard.size) allHeard.complete(Unit)
                if (count > 0) return count
                breaksWith?.let { throw it }
                Thread.sleep(1)
                samples.fill(0, 0, SILENCE)
                return SILENCE
            }

            override fun stop() = Unit

            override fun close() {
                open.decrementAndGet()
            }
        }
    }

    private companion object {
        const val SILENCE = 16
    }
}
