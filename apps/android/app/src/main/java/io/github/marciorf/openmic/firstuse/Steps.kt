package io.github.marciorf.openmic.firstuse

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.languages.languageName
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import io.github.marciorf.openmic.permissions.missing
import io.github.marciorf.openmic.settings.GroqKeySection
import io.github.marciorf.openmic.settings.Hint
import io.github.marciorf.openmic.settings.HistoryConfirmation
import io.github.marciorf.openmic.settings.Status
import io.github.marciorf.openmic.settings.SwitchRow
import io.github.marciorf.openmic.settings.Title
import io.github.marciorf.openmic.settings.Warning
import io.github.marciorf.openmic.settings.appLocale
import io.github.marciorf.openmic.settings.hint
import io.github.marciorf.openmic.settings.label
import io.github.marciorf.openmic.settings.text

// What each step shows, below its title.

@Composable
fun WelcomeStep() {
    Text(stringResource(R.string.first_use_welcome))
    Text(stringResource(R.string.first_use_welcome_free), color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun GroqKeyStep(state: GroqKeyState, onSave: (String) -> Unit, onCheck: () -> Unit) {
    Text(stringResource(R.string.first_use_key))
    if (!Step.GROQ_KEY.isReady(state, emptySet())) Hint(stringResource(R.string.first_use_key_needed))
    GroqKeySection(state, focusField = false, onFieldFocused = {}, onSave, onCheck)
}

@Composable
fun MicrophoneStep(isGranted: Boolean, isFromError: Boolean, hasNotOpened: Boolean, onAllow: () -> Unit) {
    Purpose(Permission.MICROPHONE, R.string.first_use_microphone)
    Status {
        if (isGranted) Granted(R.string.first_use_granted)
        if (isGranted && isFromError) Text(stringResource(R.string.first_use_microphone_from_error))
        if (hasNotOpened) Warning(stringResource(R.string.permissions_not_opened))
    }
    if (!isGranted) Button(onAllow) { Text(stringResource(R.string.first_use_microphone_allow)) }
}

@Composable
fun AccessibilityStep(
    isGranted: Boolean,
    needsHelp: Boolean,
    /** From Android 13 on, the service of an app from outside a store may be locked. */
    hasRestrictedSettings: Boolean,
    hasNotOpened: Boolean,
    onOpen: () -> Unit,
    onOpenApp: () -> Unit,
) {
    Purpose(Permission.ACCESSIBILITY, R.string.first_use_accessibility)
    Status {
        if (isGranted) {
            Granted(R.string.first_use_accessibility_on)
        } else if (needsHelp) {
            Warning(stringResource(R.string.first_use_accessibility_off))
        }
        if (hasNotOpened) Warning(stringResource(R.string.permissions_not_opened))
    }
    if (!isGranted) {
        Text(stringResource(if (needsHelp && hasRestrictedSettings) R.string.first_use_restricted else R.string.first_use_accessibility_where))
        if (needsHelp) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedButton(onOpenApp) { Text(stringResource(R.string.first_use_app_info)) }
                Button(onOpen) { Text(stringResource(R.string.first_use_try_again)) }
            }
        } else {
            Button(onOpen) { Text(stringResource(R.string.first_use_accessibility_open)) }
        }
    }
    Subtitle(stringResource(R.string.first_use_banks_title))
    Text(stringResource(R.string.first_use_banks))
    Subtitle(stringResource(R.string.first_use_shortcut_title))
    Text(stringResource(R.string.first_use_shortcut))
}

@Composable
fun LanguageAndHistoryStep(
    options: OptionsState,
    history: HistoryState,
    onTurnHistory: (Boolean) -> Unit,
    onAnswer: (Boolean) -> Unit,
) {
    val settings = (options as? OptionsState.Ready)?.settings
    Subtitle(stringResource(R.string.first_use_main_language))
    Status {
        when (options) {
            OptionsState.Loading -> Hint(stringResource(R.string.settings_loading))
            OptionsState.Unreadable -> Warning(stringResource(R.string.languages_unreadable))
            is OptionsState.Ready -> Text(languageName(options.settings.languages.first(), appLocale()))
        }
    }
    Hint(stringResource(R.string.first_use_main_language_hint))
    Subtitle(stringResource(R.string.history_title))
    Text(stringResource(R.string.first_use_history))
    if (settings != null) {
        SwitchRow(stringResource(R.string.history_keep), settings.history, onTurnHistory, stringResource(R.string.history_keep_hint))
    }
    Status {
        history.failure?.let { Warning(stringResource(it.text)) }
        if (options is OptionsState.Unreadable) Warning(stringResource(R.string.history_settings_unreadable))
    }
    history.question?.let { HistoryConfirmation(it, onAnswer) }
}

@Composable
fun DoneStep(granted: Set<Permission>) {
    // The user may have turned one off again on the way here.
    val missing = missing(granted).map { stringResource(it.label) }
    if (missing.isNotEmpty()) Warning(stringResource(R.string.general_summary_missing, missing.joinToString()))
    Text(stringResource(R.string.first_use_done))
}

@Composable
private fun Subtitle(text: String) = Title(text, MaterialTheme.typography.titleMedium)

/** As the settings say it, and the [limit] of what the app does with it. */
@Composable
private fun Purpose(permission: Permission, @StringRes limit: Int) =
    Text("${stringResource(permission.hint)} ${stringResource(limit)}")

@Composable
private fun Granted(@StringRes text: Int) = Row(
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Icon(painterResource(R.drawable.ic_check), contentDescription = null, tint = MaterialTheme.colorScheme.primary)
    Text(stringResource(text), color = MaterialTheme.colorScheme.primary)
}
