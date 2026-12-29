package io.github.marciorf.openmic.diagnostics

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.annotation.StringRes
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
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.CoreService
import io.github.marciorf.openmic.FieldService
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.field.Fab
import io.github.marciorf.openmic.field.Insertion
import io.github.marciorf.openmic.field.InsertionPath
import java.text.DateFormat
import java.util.Date

/** Starts the service, and shows what its core answers and what the FAB did last. */
class DiagnosticsActivity : ComponentActivity() {
    private var service by mutableStateOf<CoreService?>(null)
    private var startRefused by mutableStateOf(false)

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
                    DiagnosticsScreen {
                        FieldSection(
                            FieldService.enabled.collectAsState().value,
                            FieldService.fab.collectAsState().value,
                            FieldService.lastAttempt.collectAsState().value,
                        )
                        CoreSection(diagnostics?.value, startRefused, onCheck = { service?.checkPorts() })
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        startRefused = try {
            CoreService.start(this)
            false
        } catch (error: IllegalStateException) {
            // From Android 12 on, ForegroundServiceStartNotAllowedException:
            // the app is not in the foreground, as with the screen locked.
            Log.w("OpenMic", "Android refused to start the service", error)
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

@Composable
private fun DiagnosticsScreen(sections: @Composable () -> Unit) {
    Column(
        Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(R.string.diagnostics_title), style = MaterialTheme.typography.headlineMedium)
        sections()
    }
}

/** The FAB: whether it shows now, and what happened the last time it was touched. */
@Composable
private fun FieldSection(enabled: Boolean, fab: Fab, attempt: InsertionAttempt?) {
    val context = LocalContext.current
    Text(stringResource(R.string.diagnostics_field_service), style = MaterialTheme.typography.titleMedium)
    Text(
        stringResource(if (enabled) R.string.diagnostics_field_service_on else R.string.diagnostics_field_service_off),
    )
    Text(
        when (fab) {
            is Fab.Shown -> stringResource(R.string.diagnostics_fab_visible)
            is Fab.Hidden -> stringResource(R.string.diagnostics_fab_hidden, stringResource(fab.reason.label))
        },
    )
    Button({ context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }) {
        Text(stringResource(R.string.diagnostics_open_accessibility))
    }

    Text(stringResource(R.string.diagnostics_attempt), style = MaterialTheme.typography.titleMedium)
    if (attempt == null) {
        Text(stringResource(R.string.diagnostics_attempt_none))
        return
    }
    Text(stringResource(R.string.diagnostics_attempt_app, attempt.app, time(attempt.finishedAt)))
    val last = attempt.insertion.tries.last()
    Text(
        when (last.result) {
            Insertion.Result.WORKED -> stringResource(R.string.diagnostics_attempt_worked, stringResource(last.path.label))
            Insertion.Result.UNCONFIRMED -> stringResource(R.string.diagnostics_attempt_unconfirmed)
            else -> stringResource(R.string.diagnostics_attempt_failed)
        },
        fontWeight = FontWeight.Bold,
    )
    for (tried in attempt.insertion.tries) {
        Text(stringResource(R.string.diagnostics_try, stringResource(tried.path.label), stringResource(tried.result.label)))
    }
    FieldContent(R.string.diagnostics_text_read, attempt.insertion.text)
    val seconds = InsertionAttempt.FOLLOW_MS / 1000
    Text(stringResource(R.string.diagnostics_text_changes, seconds, attempt.changes))
    if (attempt.changes > 0) FieldContent(R.string.diagnostics_text_latest, attempt.latestText)
}

@Composable
private fun FieldContent(@StringRes label: Int, text: String?) {
    Text(stringResource(label))
    Text(
        text ?: stringResource(R.string.diagnostics_text_unreadable),
        Modifier.padding(start = 16.dp),
        fontStyle = FontStyle.Italic,
    )
}

private val Fab.Reason.label
    get() = when (this) {
        Fab.Reason.SERVICE_OFF -> R.string.diagnostics_fab_service_off
        Fab.Reason.KEYBOARD_CLOSED -> R.string.diagnostics_fab_keyboard_closed
        Fab.Reason.NO_FIELD -> R.string.diagnostics_fab_no_field
        Fab.Reason.SECRET_FIELD -> R.string.diagnostics_fab_secret_field
    }

private val InsertionPath.label
    get() = when (this) {
        InsertionPath.AT_CURSOR -> R.string.diagnostics_path_at_cursor
        InsertionPath.REPLACE_TEXT -> R.string.diagnostics_path_replace_text
        InsertionPath.PASTE -> R.string.diagnostics_path_paste
    }

private val Insertion.Result.label
    get() = when (this) {
        Insertion.Result.WORKED -> R.string.diagnostics_result_worked
        Insertion.Result.REFUSED -> R.string.diagnostics_result_refused
        Insertion.Result.NO_EFFECT -> R.string.diagnostics_result_no_effect
        Insertion.Result.UNCONFIRMED -> R.string.diagnostics_result_unconfirmed
    }

@Composable
private fun CoreSection(diagnostics: Diagnostics?, startRefused: Boolean, onCheck: () -> Unit) {
    Text(stringResource(R.string.diagnostics_service), style = MaterialTheme.typography.titleMedium)
    if (diagnostics == null) {
        Text(stringResource(if (startRefused) R.string.diagnostics_service_refused else R.string.diagnostics_service_connecting))
        return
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
