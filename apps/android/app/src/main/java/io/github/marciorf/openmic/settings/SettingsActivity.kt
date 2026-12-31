package io.github.marciorf.openmic.settings

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.ServiceActivity
import io.github.marciorf.openmic.groqkey.GroqKeyState

/** The first screen of the app. */
class SettingsActivity : ServiceActivity() {
    /** The field of the key has to get the focus, because the user has no key that works. */
    private var keyNeeded by mutableStateOf(false)

    private val dictionaryPicker = DictionaryPicker(this)

    override val asksForNotifications get() = intent.action != MICROPHONE

    private val requestMicrophone = registerForActivityResult(RequestPermission()) { granted ->
        // After two refusals Android asks no more, and only its own screen can change it.
        if (!granted && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
            startActivity(permissionsIntent(this))
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not again when Android only makes the screen anew.
        if (savedInstanceState == null) follow(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        follow(intent)
    }

    private fun follow(intent: Intent) {
        if (intent.action == GROQ_KEY) keyNeeded = true
        if (intent.action == MICROPHONE) requestMicrophone.launch(Manifest.permission.RECORD_AUDIO)
    }

    @Composable
    override fun Content() {
        val groqKey = service?.groqKey
        val keyState = groqKey?.state?.collectAsState()?.value ?: GroqKeyState(busy = true)
        SettingsPage(
            // In the order of the page.
            sections = listOf(
                Section(SectionId.GROQ_KEY, stringResource(R.string.groq_key_title), groqKeySummary(keyState)) {
                    GroqKeySection(
                        keyState,
                        focusField = keyNeeded,
                        onFieldFocused = { keyNeeded = false },
                        onSave = { groqKey?.save(it) },
                        onCheck = { groqKey?.check() },
                    )
                },
                dictionarySection(service?.dictionary, service?.dictionaryFiles, dictionaryPicker),
            ),
            needed = if (keyNeeded) SectionId.GROQ_KEY else null,
            startRefused = startRefused,
        )
    }

    companion object {
        private const val GROQ_KEY = "io.github.marciorf.openmic.GROQ_KEY"

        private const val MICROPHONE = "io.github.marciorf.openmic.MICROPHONE"

        /** Opens the settings and asks the user for the microphone. It also works from a service. */
        fun microphoneIntent(context: Context): Intent =
            Intent(context, SettingsActivity::class.java).setAction(MICROPHONE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** Opens the page of the app in the settings of Android, which has its permissions. It also works from a service. */
        fun permissionsIntent(context: Context): Intent =
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** Opens the settings on the field of the key. It also works from a service. */
        fun groqKeyIntent(context: Context): Intent =
            Intent(context, SettingsActivity::class.java).setAction(GROQ_KEY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
