package io.github.marciorf.openmic.core

import android.util.Log

/**
 * The only place that writes to `adb logcat`, which any app with the permission
 * can read. A message never has the key, a Termo, or what was said or read from
 * a field. A failure goes in as [Throwable], and only its [kinds] come out.
 */
object AppLog {
    private const val TAG = "OpenMic"

    fun info(message: String) = write(Log.INFO, message, null)

    /** The app goes on without it. */
    fun warning(message: String, cause: Throwable? = null) = write(Log.WARN, message, cause)

    fun error(message: String, cause: Throwable? = null) = write(Log.ERROR, message, cause)

    private fun write(level: Int, message: String, cause: Throwable?) {
        Log.println(level, TAG, if (cause == null) message else "$message: ${cause.kinds()}")
    }
}
