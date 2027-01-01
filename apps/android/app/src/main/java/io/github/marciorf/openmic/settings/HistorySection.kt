package io.github.marciorf.openmic.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.history.Failure
import io.github.marciorf.openmic.history.HistoryItem
import io.github.marciorf.openmic.history.HistoryItems
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.history.ItemNote
import io.github.marciorf.openmic.history.Question
import io.github.marciorf.openmic.languages.languageName
import io.github.marciorf.openmic.options.OptionsState
import java.text.DateFormat
import java.util.Date

/** What the user does in the Histórico. */
class HistoryActions(
    val turn: (isOn: Boolean) -> Unit,
    val askToClear: () -> Unit,
    val answer: (isConfirmed: Boolean) -> Unit,
    val copy: (id: Long, text: String) -> Unit,
    val delete: (id: Long) -> Unit,
)

@Composable
fun HistorySection(options: OptionsState, history: HistoryState, actions: HistoryActions) {
    val isOn = (options as? OptionsState.Ready)?.settings?.history
    if (isOn != null) {
        SwitchRow(stringResource(R.string.history_keep), isOn, actions.turn, stringResource(R.string.history_keep_hint))
    }
    val items = (history.items as? HistoryItems.Read)?.items
    Status {
        history.failure?.let { Warning(stringResource(it.text)) }
        if (options is OptionsState.Unreadable) Warning(stringResource(R.string.history_settings_unreadable))
        if (history.items is HistoryItems.Unreadable) Warning(stringResource(R.string.history_unreadable))
        // Only once that is known.
        if (items?.isEmpty() == true) Hint(stringResource(if (isOn == false) R.string.history_off else R.string.history_empty))
    }
    items?.forEach { item ->
        key(item.id) {
            HorizontalDivider()
            Item(item, history.note?.takeIf { it.id == item.id }?.kind, actions)
        }
    }
    if (history.items is HistoryItems.Unreadable || !items.isNullOrEmpty()) {
        OutlinedButton(actions.askToClear) {
            Text(stringResource(R.string.history_clear), color = MaterialTheme.colorScheme.error)
        }
    }
    history.question?.let { Confirmation(it, actions.answer) }
}

@Composable
private fun Item(item: HistoryItem, note: ItemNote.Kind?, actions: HistoryActions) {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    val state = stringResource(if (isOpen) R.string.history_item_open else R.string.history_item_closed)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) { isOpen = !isOpen }
                .semantics { stateDescription = state }
                .heightIn(min = 48.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(item.text, maxLines = if (isOpen) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
                Hint(detailsOf(item))
            }
            Icon(painterResource(R.drawable.ic_expand), contentDescription = null, Modifier.rotate(if (isOpen) 180f else 0f))
        }
        if (isOpen) {
            Column(Modifier.padding(start = 16.dp)) {
                Hint(stringResource(R.string.history_raw_text))
                Text(item.rawText)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton({ actions.copy(item.id, item.text) }) { Text(stringResource(R.string.history_copy)) }
                TextButton({ actions.copy(item.id, item.rawText) }) { Text(stringResource(R.string.history_copy_raw)) }
                TextButton({ actions.delete(item.id) }) {
                    Text(stringResource(R.string.history_delete), color = MaterialTheme.colorScheme.error)
                }
            }
        }
        Status {
            when (note) {
                ItemNote.Kind.COPIED -> Text(stringResource(R.string.history_copied), color = MaterialTheme.colorScheme.primary)
                ItemNote.Kind.NOT_COPIED -> Warning(stringResource(R.string.history_not_copied))
                ItemNote.Kind.NOT_DELETED -> Warning(stringResource(R.string.history_not_deleted))
                null -> Unit
            }
        }
    }
}

@Composable
private fun detailsOf(item: HistoryItem): String {
    val locale = appLocale()
    return listOfNotNull(
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).format(Date(item.at)),
        languageName(item.language, locale),
        if (item.cleaned) null else stringResource(R.string.history_without_cleanup),
    ).joinToString(" · ")
}

@Composable
private fun Confirmation(question: Question, onAnswer: (Boolean) -> Unit) {
    val (text, confirm) = when (question) {
        Question.TURN_OFF -> R.string.history_turn_off_question to R.string.history_turn_off_confirm
        Question.CLEAR -> R.string.history_clear_question to R.string.history_clear
    }
    AlertDialog(
        onDismissRequest = { onAnswer(false) },
        text = { Text(stringResource(text)) },
        confirmButton = {
            TextButton({ onAnswer(true) }) { Text(stringResource(confirm), color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton({ onAnswer(false) }) { Text(stringResource(R.string.settings_cancel)) } },
    )
}

/** For the title of the section. */
@Composable
fun historySummary(options: OptionsState, history: HistoryState): String {
    val items = history.items
    return when {
        options is OptionsState.Unreadable || items is HistoryItems.Unreadable -> stringResource(R.string.settings_unreadable)
        options !is OptionsState.Ready || items !is HistoryItems.Read -> stringResource(R.string.settings_loading)
        !options.settings.history -> stringResource(R.string.history_summary_off)
        items.items.isEmpty() -> stringResource(R.string.history_summary_empty)
        else -> pluralStringResource(R.plurals.history_summary_on, items.items.size, items.items.size)
    }
}

private val Failure.text
    get() = when (this) {
        Failure.TURN_ON -> R.string.history_turn_on_failed
        Failure.TURN_OFF -> R.string.history_turn_off_failed
        Failure.CLEAR -> R.string.history_clear_failed
    }
