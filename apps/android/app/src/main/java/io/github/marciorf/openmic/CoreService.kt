package io.github.marciorf.openmic

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Resources
import android.graphics.drawable.Icon
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import androidx.annotation.MainThread
import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.DocumentFolder
import io.github.marciorf.openmic.core.HttpAdapter
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.SystemAdapter
import io.github.marciorf.openmic.core.keepOpen
import io.github.marciorf.openmic.diagnostics.Diagnostics
import io.github.marciorf.openmic.diagnostics.PortCheck
import io.github.marciorf.openmic.diagnostics.summary
import io.github.marciorf.openmic.groqkey.GroqKeySettings
import io.github.marciorf.openmic.groqkey.KeyState
import io.github.marciorf.openmic.groqkey.KeyVault
import io.github.marciorf.openmic.groqkey.KeystoreCipher
import io.github.marciorf.openmic.settings.SettingsActivity
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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

    /** The key itself goes only to the HTTP adapter. */
    private lateinit var keyVault: KeyVault

    /** What the settings show and do about the Chave Groq. Only the main thread uses it. */
    lateinit var groqKey: GroqKeySettings
        private set

    /** The last check of the ports. Only the main thread uses it. */
    private var check: Job? = null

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
        keyVault = KeyVault(File(noBackupFilesDir, "groq-key"), KeystoreCipher()) { Log.e(TAG, it) }
        groqKey = GroqKeySettings(scope, keyVault, ::validateKey)
        core = scope.keepOpen(Dispatchers.IO) {
            val bundle = assets.open("core.quickjs.js").bufferedReader().use { it.readText() }
            val http = HttpAdapter(File(cacheDir, "audio"), keyVault::read)
            val storage = DocumentFolder(File(filesDir, "documents"))
            val system = SystemAdapter { Resources.getSystem().configuration.locales[0] }
            Core.load(bundle, Ports(http, storage, System::currentTimeMillis, system))
        }
        if (resources.getBoolean(R.bool.diagnostics)) checkPorts()
        refreshModels()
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

    override fun onDestroy() {
        // It also closes the core, and stops a check before it shows a notification.
        scope.cancel()
        // One from a check after Android refused the foreground would stay behind.
        getSystemService(NotificationManager::class.java).cancel(NOTIFICATION)
        super.onDestroy()
    }

    /** Calls an operation of the core, after it loads. */
    suspend fun call(operation: String, input: JsonElement = JsonNull): JsonElement = core.await().call(operation, input)

    /**
     * Makes the core use HTTP, storage and the clock. The result goes to
     * [diagnostics] and to the notification. It does nothing while a check runs,
     * because two at the same time would count as one in the document.
     */
    @MainThread
    fun checkPorts() {
        if (check?.isActive == true) return
        state.update { it.copy(lastCheck = Diagnostics.Check.Running) }
        check = scope.launch {
            // Not in the main thread, which draws the first screen at the same time.
            val result = withContext(Dispatchers.Default) { runCheck() }
            // Back in the main thread, where a service that was destroyed does not get.
            state.update { it.copy(lastCheck = result) }
            Log.i(TAG, "${state.value}")
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
        }
    }

    /** For each start of the service. The core takes other calls while it waits for the file. */
    private fun refreshModels() {
        scope.launch {
            try {
                call("refreshModels")
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.e(TAG, "The models file could not be read", error)
            }
        }
    }

    private suspend fun validateKey(): KeyState = try {
        Json.decodeFromJsonElement(call("validateKey"))
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        Log.e(TAG, "The Groq key could not be checked", error)
        throw error
    }

    private suspend fun runCheck(): Diagnostics.Check = try {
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

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, SettingsActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle(getString(R.string.service_running))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            // For how long the service has been alive.
            .setWhen(state.value.serviceStartedAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .apply {
                if (resources.getBoolean(R.bool.diagnostics)) addLastCheck()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
    }

    private fun Notification.Builder.addLastCheck() {
        val service = this@CoreService
        val check = PendingIntent.getService(
            service,
            0,
            Intent(service, CoreService::class.java).setAction(CHECK),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val summary = summary(state.value.lastCheck)
        setContentText(summary)
        setStyle(Notification.BigTextStyle().bigText(summary))
        addAction(
            Notification.Action.Builder(
                Icon.createWithResource(service, R.drawable.ic_mic),
                getString(R.string.diagnostics_check),
                check,
            ).build(),
        )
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
