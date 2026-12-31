package io.github.marciorf.openmic

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Resources
import android.graphics.drawable.Icon
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.annotation.StringRes
import androidx.core.app.ServiceCompat
import io.github.marciorf.openmic.core.AppLog
import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.DocumentFolder
import io.github.marciorf.openmic.core.HttpAdapter
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.SystemAdapter
import io.github.marciorf.openmic.core.keepOpen
import io.github.marciorf.openmic.core.kinds
import io.github.marciorf.openmic.core.settingsIn
import io.github.marciorf.openmic.diagnostics.Diagnostics
import io.github.marciorf.openmic.diagnostics.PortCheck
import io.github.marciorf.openmic.diagnostics.summary
import io.github.marciorf.openmic.dictation.AndroidMicrophone
import io.github.marciorf.openmic.dictation.Capture
import io.github.marciorf.openmic.dictation.CoreSpeechToText
import io.github.marciorf.openmic.dictation.Recorder
import io.github.marciorf.openmic.dictation.SpeechToText
import io.github.marciorf.openmic.field.FabHeight
import io.github.marciorf.openmic.groqkey.GroqKeySettings
import io.github.marciorf.openmic.groqkey.KeyState
import io.github.marciorf.openmic.groqkey.KeyVault
import io.github.marciorf.openmic.groqkey.KeystoreCipher
import io.github.marciorf.openmic.settings.SettingsActivity
import io.github.marciorf.openmic.widget.WidgetState
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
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
 * The foreground service with all that the app has only one of: the core, the
 * vault of the Chave Groq and what the settings show of it, the recorder, and
 * the settings that a Ditado and the FAB use. It has the type of the microphone
 * while one is open, and its notification tells what the Ditado does. It runs
 * with or without a screen: the screens and [FieldService] get to these through it.
 */
class CoreService : Service() {
    private val startedAt = SystemClock.elapsedRealtime()
    private val state = MutableStateFlow(Diagnostics(serviceStartedAt = System.currentTimeMillis()))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var core: Deferred<Core>

    /** The key itself goes only to the HTTP adapter, and its last 4 characters to the settings. */
    private lateinit var keyVault: KeyVault

    /** Records in the foreground, with the notification that Android asks for. */
    lateinit var recorder: Recorder
        private set

    lateinit var speechToText: SpeechToText
        private set

    /**
     * How many recordings have the microphone. The one of a Ditado that was
     * cancelled may close it after the next one opens it. The recorder changes
     * this from its own threads.
     */
    private val openMicrophones = AtomicInteger()

    /** Whether the user wants the sounds of a Ditado, which are on by default. Only the main thread uses it. */
    var hasSounds = true
        private set

    /** Only the main thread uses it. */
    val fabHeight = FabHeight(scope, { AppLog.error(it) }) { call("changeSettings", it) }

    /** What the notification says. Only the main thread changes it. */
    @Volatile
    private var title = R.string.service_running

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
        val texts = inAppLanguage()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, texts.getString(R.string.service_channel), NotificationManager.IMPORTANCE_LOW),
        )
        keyVault = KeyVault(File(noBackupFilesDir, "groq-key"), KeystoreCipher()) { AppLog.error(it) }
        groqKey = GroqKeySettings(scope, keyVault, ::validateKey)
        // Not in the cache, which Android may empty: the audio of a Ditado that
        // failed stays there. This folder is in no backup.
        val audio = File(noBackupFilesDir, "audio")
        recorder = Recorder(audio, ::openMicrophone)
        // Before any touch on the FAB, which could start a new one. An error does not outlive the app, so nothing would use its audio.
        recorder.deleteLeftBehind()
        core = scope.keepOpen(Dispatchers.IO) {
            val bundle = assets.open("core.quickjs.js").bufferedReader().use { it.readText() }
            val http = HttpAdapter(audio, keyVault::read)
            val storage = DocumentFolder(File(filesDir, "documents"))
            val system = SystemAdapter { Resources.getSystem().configuration.locales[0] }
            Core.load(bundle, Ports(http, storage, System::currentTimeMillis, system))
        }
        speechToText = CoreSpeechToText(scope, { AppLog.error(it) }, ::call)
        if (resources.getBoolean(R.bool.diagnostics)) checkPorts()
        inBackground("refreshModels", "The models file could not be read")
        // It deletes the Ditados that are too old.
        inBackground("history", "The Histórico could not be read")
        inBackground("settings", "The settings could not be read") {
            val settings = settingsIn(it)
            hasSounds = settings.sounds
            fabHeight.onSettings(settings)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            showInForeground()
        } catch (error: IllegalStateException) {
            // Android can refuse it when nothing of the app is on the screen.
            AppLog.warning("The service could not start in the foreground", error)
            stopSelf()
            return START_NOT_STICKY
        } catch (error: SecurityException) {
            // The type of the microphone was refused, and who opens it is told too.
            AppLog.warning("The service cannot use the microphone", error)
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

    /** Calls an operation of the core, after it loads. See [Core.call]. */
    suspend fun call(
        operation: String,
        input: JsonElement = JsonNull,
        isCancelled: () -> Boolean = { false },
    ): JsonElement = core.await().call(operation, input, isCancelled)

    /** Throws when Android cannot read the key. */
    suspend fun hasKey(): Boolean = keyVault.hasKey()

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
            AppLog.info("${state.value}")
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
        }
    }

    /** Keeps the notification up to date with the Ditado. */
    @MainThread
    @Synchronized
    fun show(state: WidgetState) {
        if (state.title == title) return
        title = state.title
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
    }

    /**
     * Android gives the microphone to an app without a screen only while it has
     * a service in the foreground for that. It lets one start here because the
     * FAB, which the user has just touched, is a window of the app.
     */
    private fun openMicrophone(): Capture {
        openMicrophones.incrementAndGet()
        try {
            // It may not be in the foreground yet, as after the phone restarts.
            start(this)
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
    private fun showInForeground() {
        var type = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        if (openMicrophones.get() > 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        ServiceCompat.startForeground(this, NOTIFICATION, notification(), type)
    }

    /** For each start of the service. The core takes other calls meanwhile. */
    private fun inBackground(operation: String, failed: String, onAnswer: (JsonElement) -> Unit = {}) {
        scope.launch {
            try {
                onAnswer(call(operation))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                AppLog.error(failed, error)
            }
        }
    }

    private suspend fun validateKey(): KeyState = try {
        Json.decodeFromJsonElement(call("validateKey"))
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        AppLog.error("The Groq key could not be checked", error)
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
        AppLog.error("The port check failed", error)
        Diagnostics.Check.Failed(error.kinds())
    }

    private fun notification(): Notification {
        val texts = inAppLanguage()
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, SettingsActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle(texts.getString(title))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            // For how long the service has been alive.
            .setWhen(state.value.serviceStartedAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .apply {
                if (resources.getBoolean(R.bool.diagnostics)) addLastCheck(texts)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
    }

    private fun Notification.Builder.addLastCheck(texts: Context) {
        val service = this@CoreService
        val check = PendingIntent.getService(
            service,
            0,
            Intent(service, CoreService::class.java).setAction(CHECK),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val summary = texts.summary(state.value.lastCheck)
        setContentText(summary)
        setStyle(Notification.BigTextStyle().bigText(summary))
        addAction(
            Notification.Action.Builder(
                Icon.createWithResource(service, R.drawable.ic_mic),
                texts.getString(R.string.diagnostics_check),
                check,
            ).build(),
        )
    }

    companion object {
        private const val CHANNEL = "service"
        private const val NOTIFICATION = 1
        private const val CHECK = "io.github.marciorf.openmic.CHECK"

        /** Android refuses it from the background, without a screen or a window of the app. */
        fun start(context: Context) {
            context.startForegroundService(Intent(context, CoreService::class.java))
        }
    }
}

private val WidgetState.title: Int
    @StringRes get() = when (this) {
        WidgetState.Fab, WidgetState.Done, is WidgetState.Told, is WidgetState.Failed -> R.string.service_running
        WidgetState.Recording, is WidgetState.Ending -> R.string.service_recording
        is WidgetState.Processing -> R.string.service_processing
    }
