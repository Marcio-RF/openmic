package io.github.marciorf.openmic.settings

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import io.github.marciorf.openmic.CoreService
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.ServiceActivity
import io.github.marciorf.openmic.firstuse.FirstUseActivity
import io.github.marciorf.openmic.firstuse.opensFirstUse
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.PermissionRequests
import io.github.marciorf.openmic.permissions.grantedPermissions

/**
 * The settings. The icon of the app also opens this screen, which gives its
 * place to the first use until the user has finished it. Any other intent opens the settings.
 */
class SettingsActivity : ServiceActivity() {
    /** The field of the key has to get the focus, because the user has no key that works. */
    private var keyNeeded by mutableStateOf(false)

    /** The icon of the app opened it, and the options do not say yet whether the first use comes instead. */
    private var isDeciding by mutableStateOf(false)

    private val permissions = PermissionRequests(this)

    private val dictionaryPicker = DictionaryPicker(this)

    override val asksForNotifications get() = !isFromIcon(intent)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not again when Android only makes the screen anew.
        if (savedInstanceState == null) follow(intent)
        isDeciding = savedInstanceState?.getBoolean(DECIDING) ?: isFromIcon(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(DECIDING, isDeciding)
    }

    private fun isFromIcon(intent: Intent) = intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER)

    private fun decide(opensFirstUse: Boolean) {
        if (opensFirstUse) {
            startActivity(FirstUseActivity.intent(this))
            finish()
        } else {
            isDeciding = false
            askForNotifications()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        follow(intent)
    }

    private fun follow(intent: Intent) {
        if (intent.action == GROQ_KEY) keyNeeded = true
    }

    /** What changed without this screen: a Ditado, or the language of the phone. */
    override fun onService(service: CoreService) {
        service.options.reload()
        service.dictionary.reload()
        service.history.reload()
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
        if (isDeciding && !startRefused) {
            val opensFirstUse = opensFirstUse(options)
            LaunchedEffect(opensFirstUse) { if (opensFirstUse != null) decide(opensFirstUse) }
            Box(Modifier.fillMaxSize(), Alignment.Center) { Text(stringResource(R.string.settings_loading)) }
            return
        }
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
                        permissions.notOpened,
                        onSounds = { service?.options?.turnSounds(it) },
                        onPermission = { permissions.change(it, isGranted = it in granted) },
                        onFirstUse = { startActivity(FirstUseActivity.intent(this)) },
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

        private const val DECIDING = "deciding"

        /** Opens the settings on the field of the key. It also works from a service. */
        fun groqKeyIntent(context: Context): Intent =
            Intent(context, SettingsActivity::class.java).setAction(GROQ_KEY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
