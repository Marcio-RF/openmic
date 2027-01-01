package io.github.marciorf.openmic

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.github.marciorf.openmic.core.AppLog
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.options.OptionsState

/** A screen that starts the service and, while it is visible, is connected to it. */
abstract class ServiceActivity : ComponentActivity() {
    /** Null until it connects. */
    protected var service by mutableStateOf<CoreService?>(null)
        private set

    /** Android did not let the service start, so [service] will not come. */
    protected var startRefused by mutableStateOf(false)
        private set

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            val service = (binder as CoreService.LocalBinder).service
            this@ServiceActivity.service = service
            onService(service)
        }

        override fun onServiceDisconnected(name: ComponentName) {
            service = null
        }
    }

    private val requestNotifications = registerForActivityResult(RequestPermission()) {}

    /** At once. A screen that has something else to show first leaves it for later, with [askForNotifications]. */
    protected open val asksForNotifications: Boolean get() = true

    /** Each time that the user comes to this screen, once the [service] is there. */
    protected open fun onService(service: CoreService) = Unit

    @Composable
    protected abstract fun Content()

    // What the service knows, and the same as while it loads when this screen is not connected to it.

    @Composable
    protected fun optionsState(): OptionsState = service?.options?.state?.collectAsState()?.value ?: OptionsState.Loading

    @Composable
    protected fun historyState(): HistoryState = service?.history?.state?.collectAsState()?.value ?: HistoryState()

    @Composable
    protected fun groqKeyState(): GroqKeyState = service?.groqKey?.state?.collectAsState()?.value ?: GroqKeyState(busy = true)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null && asksForNotifications) askForNotifications()
        setContent {
            MaterialTheme(if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
                Surface(Modifier.fillMaxSize()) { Content() }
            }
        }
    }

    /** Without it the service still runs, but its notification does not show. */
    protected fun askForNotifications() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun onStart() {
        super.onStart()
        startRefused = try {
            CoreService.start(this)
            false
        } catch (error: IllegalStateException) {
            // From Android 12 on, ForegroundServiceStartNotAllowedException:
            // the app is not in the foreground, as with the screen locked.
            AppLog.warning("Android refused to start the service", error)
            true
        }
        // The service was started, so it goes on when the screen lets it go.
        bindService(Intent(this, CoreService::class.java), connection, 0)
    }

    override fun onStop() {
        unbindService(connection)
        service = null
        super.onStop()
    }
}
