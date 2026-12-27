package io.github.marciorf.openmic.diagnostics

import android.Manifest
import android.content.ComponentName
import android.content.Context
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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.CoreService
import io.github.marciorf.openmic.R
import java.text.DateFormat
import java.util.Date

/** Starts the service and shows what its core answers to a call that uses the three ports. */
class DiagnosticsActivity : ComponentActivity() {
    private var service by mutableStateOf<CoreService?>(null)

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            service = (binder as CoreService.LocalBinder).service
        }

        override fun onServiceDisconnected(name: ComponentName) {
            service = null
        }
    }

    private val requestNotifications = registerForActivityResult(RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Without it the service still runs, but its notification does not show.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && savedInstanceState == null) {
            requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        setContent {
            MaterialTheme(if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
                Surface(Modifier.fillMaxSize()) {
                    val diagnostics = service?.diagnostics?.collectAsState()
                    DiagnosticsScreen(diagnostics?.value, onCheck = { service?.checkPorts() })
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        CoreService.start(this)
        // The service was started, so it goes on when the screen lets it go.
        bindService(Intent(this, CoreService::class.java), connection, 0)
    }

    override fun onStop() {
        unbindService(connection)
        service = null
        super.onStop()
    }
}

@Composable
private fun DiagnosticsScreen(diagnostics: Diagnostics?, onCheck: () -> Unit) {
    Column(
        Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(R.string.diagnostics_title), style = MaterialTheme.typography.headlineMedium)

        Text(stringResource(R.string.diagnostics_service), style = MaterialTheme.typography.titleMedium)
        if (diagnostics == null) {
            Text(stringResource(R.string.diagnostics_service_connecting))
            return@Column
        }
        Text(stringResource(R.string.diagnostics_service_since, time(diagnostics.serviceStartedAt)))
        diagnostics.loadedAfterMs?.let { Text(stringResource(R.string.diagnostics_loaded, it)) }
        diagnostics.firstAnswerAfterMs?.let { Text(stringResource(R.string.diagnostics_first_answer, it)) }

        Text(stringResource(R.string.diagnostics_last_check), style = MaterialTheme.typography.titleMedium)
        Text(LocalContext.current.summary(diagnostics.lastCheck))
        Button(onCheck, enabled = diagnostics.lastCheck != Diagnostics.Check.Running) {
            Text(stringResource(R.string.diagnostics_check))
        }
    }
}

/** The result of a check, one line for each port. */
fun Context.summary(check: Diagnostics.Check): String = when (check) {
    Diagnostics.Check.Running -> getString(R.string.diagnostics_checking)
    is Diagnostics.Check.Failed -> getString(R.string.diagnostics_failed, check.message)
    is Diagnostics.Check.Done -> with(check.result) {
        listOf(
            getString(R.string.diagnostics_checked, time(check.finishedAt), check.tookMs),
            http.status?.let { getString(R.string.diagnostics_http_status, it) }
                ?: getString(R.string.diagnostics_http_failed, http.type),
            getString(R.string.diagnostics_document, document.runs),
            getString(R.string.diagnostics_clock, time(now)),
        ).joinToString("\n")
    }
}

private fun time(epochMs: Long): String = DateFormat.getTimeInstance(DateFormat.MEDIUM).format(Date(epochMs))
