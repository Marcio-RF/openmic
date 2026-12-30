package io.github.marciorf.openmic.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.editableText
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.groqkey.Check
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.groqkey.KeyState
import io.github.marciorf.openmic.groqkey.SaveError
import io.github.marciorf.openmic.groqkey.Saved

@Composable
fun GroqKeySection(
    state: GroqKeyState,
    focusField: Boolean,
    onFieldFocused: () -> Unit,
    onSave: (String) -> Unit,
    onCheck: () -> Unit,
) {
    // Not `rememberTextFieldState`, which gives the text to Android to keep.
    var field by remember { mutableStateOf(TextFieldState()) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(focusField) {
        if (focusField) {
            focus.requestFocus()
            onFieldFocused()
        }
    }
    val save = {
        if (!state.busy) {
            onSave(field.text.toString())
            // A new one, because the old one can undo.
            field = TextFieldState()
        }
    }

    OutlinedSecureTextField(
        field,
        Modifier
            .fillMaxWidth()
            .focusRequester(focus)
            // Compose would give what was typed to every accessibility service.
            .semantics { editableText = AnnotatedString("•".repeat(field.text.length)) },
        label = { Text(stringResource(R.string.groq_key_field)) },
        onKeyboardAction = { save() },
    )
    Button(save, enabled = !state.busy) { Text(stringResource(R.string.groq_key_save)) }
    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        state.saveError?.let { Text(stringResource(it.text), color = MaterialTheme.colorScheme.error) }
        SavedKey(state.saved)
    }
    if (state.saved is Saved.Key) {
        OutlinedButton(onCheck, enabled = !state.busy) { Text(stringResource(R.string.groq_key_check)) }
    }
    ExternalLink("https://console.groq.com/keys", stringResource(R.string.groq_key_create))
    Text(stringResource(R.string.groq_key_notice))
    ExternalLink("https://console.groq.com/settings/data-controls", stringResource(R.string.groq_key_data_controls))
    Text(
        stringResource(R.string.groq_key_storage),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodySmall,
    )
}

/** For the title of the section. */
@Composable
fun groqKeySummary(state: GroqKeyState): String = when (val saved = state.saved) {
    Saved.Loading -> stringResource(R.string.groq_key_loading)
    Saved.None -> stringResource(R.string.groq_key_summary_none)
    Saved.Unreadable -> stringResource(R.string.groq_key_summary_unreadable)
    is Saved.Key -> when (saved.check) {
        Check.Checking -> stringResource(R.string.groq_key_checking)
        KeyState.Valid -> stringResource(R.string.groq_key_summary_valid, saved.last4)
        KeyState.Refused -> stringResource(R.string.groq_key_summary_refused, saved.last4)
        Check.NotChecked, Check.Failed, KeyState.NoConnection, is KeyState.Unverified ->
            stringResource(R.string.groq_key_summary_not_checked, saved.last4)
    }
}

@Composable
private fun SavedKey(saved: Saved) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    when (saved) {
        Saved.Loading -> Text(stringResource(R.string.groq_key_loading), color = muted)
        Saved.None -> Text(stringResource(R.string.groq_key_none), color = muted)
        Saved.Unreadable -> Text(stringResource(R.string.groq_key_unreadable), color = MaterialTheme.colorScheme.error)
        is Saved.Key -> {
            Text(stringResource(R.string.groq_key_saved, saved.last4))
            CheckResult(saved.check, muted)
        }
    }
}

@Composable
private fun CheckResult(check: Check, muted: Color) = when (check) {
    Check.NotChecked -> Text(stringResource(R.string.groq_key_not_checked), color = muted)
    Check.Checking -> Text(stringResource(R.string.groq_key_checking), color = muted)
    KeyState.Valid -> Text(stringResource(R.string.groq_key_valid), color = MaterialTheme.colorScheme.primary)
    Check.Failed -> Warning(stringResource(R.string.groq_key_check_failed))
    KeyState.Refused -> Warning(stringResource(R.string.groq_key_refused))
    KeyState.NoConnection -> Warning(stringResource(R.string.groq_key_no_connection))
    is KeyState.Unverified -> Warning(stringResource(R.string.groq_key_unverified, check.status))
}

@Composable
private fun Warning(text: String) = Text(text, color = MaterialTheme.colorScheme.error)

private val SaveError.text
    get() = when (this) {
        SaveError.MALFORMED -> R.string.groq_key_malformed
        SaveError.VAULT -> R.string.groq_key_vault
    }

/** Opens in the browser of the user. */
@Composable
private fun ExternalLink(address: String, text: String) {
    val style = SpanStyle(MaterialTheme.colorScheme.primary, textDecoration = TextDecoration.Underline)
    Text(
        buildAnnotatedString {
            withLink(LinkAnnotation.Url(address, TextLinkStyles(style))) { append(text) }
        },
        Modifier.padding(vertical = 8.dp),
    )
}
