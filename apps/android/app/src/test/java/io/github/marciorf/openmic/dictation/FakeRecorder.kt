package io.github.marciorf.openmic.dictation

import java.io.File
import kotlinx.coroutines.Job

/** Records files of no real audio in [folder], in the time of the test. */
class FakeRecorder(private val folder: File) : SpeechRecorder {
    val files get() = folder.list().orEmpty().toList()

    var durationMs = 2_000L
    var loudnessDb = -30
    var voicePeriods = 30
    var cutBy: Exception? = null

    /** What happens before the microphone is open. */
    var opening: suspend () -> Unit = {}

    /** What happens while it records. */
    var recording: suspend () -> Unit = {}

    /** What happens after the order to stop. */
    var ending: suspend () -> Unit = {}

    var timesAsked = 0
        private set

    var hadSound: Boolean? = null
        private set

    /** Gives a level to the last recording. */
    var hear: (Float) -> Unit = {}
        private set

    override suspend fun record(stop: Job, hasSound: Boolean, onStarted: () -> Unit, onLevel: (Float) -> Unit): Audio {
        val file = File(folder, "recording-${++timesAsked}")
        hadSound = hasSound
        hear = onLevel
        try {
            opening()
            file.writeText("audio")
            onStarted()
            recording()
            if (cutBy == null) stop.join()
            ending()
            return Audio(file, durationMs, loudnessDb, voicePeriods, cutBy)
        } catch (error: Throwable) {
            file.delete()
            throw error
        }
    }
}
