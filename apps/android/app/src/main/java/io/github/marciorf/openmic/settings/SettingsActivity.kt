package io.github.marciorf.openmic.settings

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import io.github.marciorf.openmic.CoreService
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.ServiceActivity
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import io.github.marciorf.openmic.permissions.grantedPermissions
import io.github.marciorf.openmic.permissions.openScreenOf

/** The first screen of the app. */
class SettingsActivity : ServiceActivity() {
    /** The field of the key has to get the focus, because the user has no key that works. */
    private var keyNeeded by mutableStateOf(false)

    /** This phone has no screen for this permission. */
    private var notOpened by mutableStateOf<Permission?>(null)

    private val dictionaryPicker = DictionaryPicker(this)

    override val asksForNotifications get() = intent.action != MICROPHONE

    private val requestMicrophone = registerForActivityResult(RequestPermission()) { granted ->
        // After two refusals Android asks no more, and only its own screen can change it.
        if (!granted && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
            open(Permission.MICROPHONE)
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

    /** What changed without this screen: a Ditado, or the language of the phone. */
    override fun onService(service: CoreService) {
        service.options.reload()
        service.dictionary.reload()
        service.history.reload()
    }

    private fun change(permission: Permission, isGranted: Boolean) {
        notOpened = null
        if (permission == Permission.MICROPHONE && !isGranted) {
            requestMicrophone.launch(Manifest.permission.RECORD_AUDIO)
        } else {
            open(permission)
        }
    }

    private fun open(permission: Permission) {
        notOpened = permission.takeUnless(::openScreenOf)
    }

    private val historyActions = HistoryActions(
        turn = { service?.history?.turn(it) },
        askToClear = { service?.history?.askToClear() },
        answer = { service?.history?.answer(it) },
        copy = { id, text -> service?.history?.copy(id, text) },
        delete = { service?.history?.delete(it) },
    )

    @Composable
    override fun Content() {
        val groqKey = service?.groqKey
        val options = service?.options?.state?.collectAsState()?.value ?: OptionsState.Loading
        val history = service?.history?.state?.collectAsState()?.value ?: HistoryState()
        val granted = grantedPermissions()
        val keyState = groqKey?.state?.collectAsState()?.value ?: GroqKeyState(busy = true)
        SettingsPage(
            // In the order of the page.
            sections = listOf(
                Section(SectionId.GENERAL, stringResource(R.string.general_title), generalSummary(options, granted)) {
                    GeneralSection(
                        options,
                        granted,
                        notOpened,
                        onSounds = { service?.options?.turnSounds(it) },
                        onPermission = { change(it, isGranted = it in granted) },
                    )
                },
                Section(SectionId.GROQ_KEY, stringResource(R.string.groq_key_title), groqKeySummary(keyState)) {
                    GroqKeySection(
                        keyState,
                        focusField = keyNeeded,
                        onFieldFocused = { keyNeeded = false },
                        onSave = { groqKey?.save(it) },
                        onCheck = { groqKey?.check() },
                    )
                },
                Section(SectionId.LANGUAGES, stringResource(R.string.languages_title), languagesSummary(options)) {
                    LanguagesSection(options, service?.languages?.collectAsState()?.value) { service?.options?.changeLanguages(it) }
                },
                dictionarySection(service?.dictionary, service?.dictionaryFiles, dictionaryPicker),
                Section(SectionId.HISTORY, stringResource(R.string.history_title), historySummary(options, history)) {
                    HistorySection(options, history, historyActions)
                },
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

        /** Opens the settings on the field of the key. It also works from a service. */
        fun groqKeyIntent(context: Context): Intent =
            Intent(context, SettingsActivity::class.java).setAction(GROQ_KEY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
