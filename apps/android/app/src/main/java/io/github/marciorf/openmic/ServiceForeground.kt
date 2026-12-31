package io.github.marciorf.openmic

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.annotation.MainThread
import androidx.annotation.StringRes
import androidx.core.app.ServiceCompat
import io.github.marciorf.openmic.core.AppLog
import io.github.marciorf.openmic.dictation.AndroidMicrophone
import io.github.marciorf.openmic.dictation.Capture
import java.util.concurrent.atomic.AtomicInteger

/**
 * Keeps [CoreService] in the foreground, with the type of the microphone while
 * one is open, and with its notification. The main thread and the ones of the
 * recorder use it. What changes the notification and what shows it take turns,
 * or an old title could end up over a new one.
 */
class ServiceForeground(
    private val service: Service,
    /** Makes the notification with this title. Any of the threads calls it. */
    private val notification: (title: Int) -> Notification,
) {
    /**
     * How many recordings have the microphone. The one of a Ditado that was
     * cancelled may close it after the next one opens it. The recorder changes
     * this from its own threads.
     */
    private val openMicrophones = AtomicInteger()

    /** What the notification says. Only the main thread changes it. */
    @Volatile
    private var title = R.string.service_running

    @MainThread
    @Synchronized
    fun show(@StringRes title: Int) {
        if (title == this.title) return
        this.title = title
        refresh()
    }

    /** Shows the notification made again, with the same title. */
    fun refresh() = notifications().notify(NOTIFICATION, notification(title))

    fun removeNotification() = notifications().cancel(NOTIFICATION)

    /**
     * Android gives the microphone to an app without a screen only while it has
     * a service in the foreground for that. It lets one start here because the
     * FAB, which the user has just touched, is a window of the app.
     */
    fun openMicrophone(): Capture {
        openMicrophones.incrementAndGet()
        try {
            // It may not be in the foreground yet, as after the phone restarts.
            CoreService.start(service)
            showInForeground()
            val capture = AndroidMicrophone().open()
            return object : Capture by capture {
                override fun close() {
                    capture.close()
                    microphoneClosed()
                }
            }
        } catch (error: Exception) {
            microphoneClosed()
            throw error
        }
    }

    private fun microphoneClosed() {
        openMicrophones.decrementAndGet()
        try {
            showInForeground()
        } catch (error: IllegalStateException) {
            AppLog.warning("The service left the foreground", error)
        }
    }

    /** With the type of what it does now: the one of the microphone needs its permission. */
    @Synchronized
    fun showInForeground() {
        var type = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        if (openMicrophones.get() > 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        ServiceCompat.startForeground(service, NOTIFICATION, notification(title), type)
    }

    private fun notifications() = service.getSystemService(NotificationManager::class.java)

    private companion object {
        const val NOTIFICATION = 1
    }
}
