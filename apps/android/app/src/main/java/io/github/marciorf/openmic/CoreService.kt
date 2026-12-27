package io.github.marciorf.openmic

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import io.github.marciorf.openmic.core.ClockPort
import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.DocumentFolder
import io.github.marciorf.openmic.core.HttpAdapter
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.diagnostics.Diagnostics
import io.github.marciorf.openmic.diagnostics.DiagnosticsActivity
import io.github.marciorf.openmic.diagnostics.PortCheck
import io.github.marciorf.openmic.diagnostics.summary
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * The foreground service that keeps the only instance of the core alive. It
 * runs with or without a screen, and the screens call the core through it.
 */
class CoreService : Service() {
    private val startedAt = SystemClock.elapsedRealtime()
    private val state = MutableStateFlow(Diagnostics(serviceStartedAt = System.currentTimeMillis()))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var core: Deferred<Core>

    val diagnostics: StateFlow<Diagnostics> get() = state

    inner class LocalBinder : Binder() {
        val service get() = this@CoreService
    }

    override fun onBind(intent: Intent): IBinder = LocalBinder()

    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.service_channel), NotificationManager.IMPORTANCE_LOW),
        )
        core = scope.async(Dispatchers.IO) {
            val bundle = assets.open("core.quickjs.js").bufferedReader().use { it.readText() }
            val http = HttpAdapter(File(cacheDir, "audio"))
            Core.load(bundle, Ports(http, DocumentFolder(File(filesDir, "documents")), ClockPort(System::currentTimeMillis)))
        }
        checkPorts()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            startForeground(NOTIFICATION, notification())
        } catch (error: IllegalStateException) {
            // Android can refuse it when it restarts the service by itself.
            Log.w(TAG, "The service could not start in the foreground", error)
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == CHECK) checkPorts()
        return START_STICKY
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun onDestroy() {
        if (core.isCompleted && core.getCompletionExceptionOrNull() == null) core.getCompleted().close()
        scope.cancel()
        super.onDestroy()
    }

    /** Calls an operation of the core, after it loads. */
    suspend fun call(operation: String, input: JsonElement = JsonNull): JsonElement = core.await().call(operation, input)

    /** Makes the core use its three ports. The result goes to [diagnostics] and to the notification. */
    fun checkPorts() {
        state.update { it.copy(lastCheck = Diagnostics.Check.Running) }
        // Not in the main thread, which draws the first screen at the same time.
        scope.launch(Dispatchers.Default) {
            val check = try {
                core.await()
                val calledAt = SystemClock.elapsedRealtime()
                state.update { it.copy(loadedAfterMs = it.loadedAfterMs ?: (calledAt - startedAt)) }
                val result = Json.decodeFromJsonElement<PortCheck>(call("checkPorts"))
                val answeredAt = SystemClock.elapsedRealtime()
                state.update { it.copy(firstAnswerAfterMs = it.firstAnswerAfterMs ?: (answeredAt - startedAt)) }
                Diagnostics.Check.Done(result, System.currentTimeMillis(), answeredAt - calledAt)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.e(TAG, "The port check failed", error)
                Diagnostics.Check.Failed(error.message ?: error.toString())
            }
            state.update { it.copy(lastCheck = check) }
            Log.i(TAG, "${state.value}")
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
        }
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, DiagnosticsActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val check = PendingIntent.getService(
            this,
            0,
            Intent(this, CoreService::class.java).setAction(CHECK),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val summary = summary(state.value.lastCheck)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle(getString(R.string.service_running))
            .setContentText(summary)
            .setStyle(Notification.BigTextStyle().bigText(summary))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            // For how long the service has been alive.
            .setWhen(state.value.serviceStartedAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, R.drawable.ic_mic),
                    getString(R.string.diagnostics_check),
                    check,
                ).build(),
            )
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
    }

    companion object {
        private const val TAG = "OpenMic"
        private const val CHANNEL = "service"
        private const val NOTIFICATION = 1
        private const val CHECK = "io.github.marciorf.openmic.CHECK"

        /** Only a visible screen may do this: Android refuses it from the background. */
        fun start(context: Context) {
            context.startForegroundService(Intent(context, CoreService::class.java))
        }
    }
}
