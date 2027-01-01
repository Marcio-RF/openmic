package io.github.marciorf.openmic.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.languages.KnownLanguages
import io.github.marciorf.openmic.languages.languageName
import io.github.marciorf.openmic.languages.movedUp
import io.github.marciorf.openmic.languages.toAdd
import io.github.marciorf.openmic.languages.with
import io.github.marciorf.openmic.languages.without
import io.github.marciorf.openmic.options.Option
import io.github.marciorf.openmic.options.OptionsState
import java.util.Locale

/** The Idiomas do usuário. */
@Composable
fun LanguagesSection(
    options: OptionsState,
    /** Null until the core says them. */
    known: KnownLanguages?,
    onChange: (edit: (List<String>) -> List<String>) -> Unit,
) {
    if (options is OptionsState.Ready && known != null) UserLanguages(options.settings.languages, known, onChange)
    Status {
        if (options is OptionsState.Unreadable) Warning(stringResource(R.string.languages_unreadable))
        if ((options as? OptionsState.Ready)?.failed == Option.LANGUAGES) Warning(stringResource(R.string.languages_failed))
    }
}

@Composable
private fun UserLanguages(
    languages: List<String>,
    known: KnownLanguages,
    onChange: (edit: (List<String>) -> List<String>) -> Unit,
) {
    var isAdding by rememberSaveable { mutableStateOf(false) }
    Text(stringResource(R.string.languages_hint))
    Column {
        languages.forEachIndexed { index, language ->
            LanguageRow(
                languageName(language, appLocale()),
                isMain = index == 0,
                isVerified = language in known.verified,
                isOnly = languages.size == 1,
                onMoveUp = { onChange { it.movedUp(language) } },
                onRemove = { onChange { it.without(language) } },
            )
        }
    }
    OutlinedButton({ isAdding = true }) { Text(stringResource(R.string.languages_add)) }
    Hint(stringResource(if (languages.size == 1) R.string.languages_one else R.string.languages_many))
    Hint(stringResource(R.string.languages_not_verified_hint))
    if (isAdding) {
        AddLanguage(
            languages,
            known,
            onAdd = { language ->
                isAdding = false
                onChange { it.with(language) }
            },
            onCancel = { isAdding = false },
        )
    }
}

@Composable
private fun LanguageRow(
    name: String,
    isMain: Boolean,
    isVerified: Boolean,
    isOnly: Boolean,
    onMoveUp: () -> Unit,
    onRemove: () -> Unit,
) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
        Text(name)
        if (isMain) Badge(stringResource(R.string.languages_main), MaterialTheme.colorScheme.primary)
        if (!isVerified) NotVerified()
    }
    // The main one has nowhere to go up to.
    if (!isMain) {
        IconButton(onMoveUp) {
            Icon(painterResource(R.drawable.ic_expand), stringResource(R.string.languages_move_up, name), Modifier.rotate(180f))
        }
    }
    IconButton(onRemove, enabled = !isOnly) {
        Icon(painterResource(R.drawable.ic_cancel), stringResource(R.string.languages_remove, name))
    }
}

@Composable
private fun AddLanguage(languages: List<String>, known: KnownLanguages, onAdd: (String) -> Unit, onCancel: () -> Unit) {
    val locale = appLocale()
    val toAdd = remember(languages, known, locale) { known.toAdd(languages, locale) }
    AlertDialog(
        onDismissRequest = onCancel,
        confirmButton = {},
        dismissButton = { TextButton(onCancel) { Text(stringResource(R.string.settings_cancel)) } },
        title = { Text(stringResource(R.string.languages_choose)) },
        text = {
            LazyColumn {
                items(toAdd, key = { it }) { language ->
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .clickable(role = Role.Button) { onAdd(language) }
                            .heightIn(min = 48.dp)
                            .padding(vertical = 4.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        Column {
                            Text(languageName(language, locale), color = MaterialTheme.colorScheme.onSurface)
                            if (language !in known.verified) NotVerified()
                        }
                    }
                }
            }
        },
    )
}

@Composable
private fun NotVerified() = Badge(stringResource(R.string.languages_not_verified), MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun Badge(text: String, color: Color) = Text(text, color = color, style = MaterialTheme.typography.labelMedium)

/** For the title of the section: the main one first. */
@Composable
fun languagesSummary(options: OptionsState): String = when (options) {
    OptionsState.Loading -> stringResource(R.string.settings_loading)
    OptionsState.Unreadable -> stringResource(R.string.settings_unreadable)
    is OptionsState.Ready -> {
        val locale = appLocale()
        options.settings.languages.joinToString { languageName(it, locale) }
    }
}

/** The language of the texts of the app, which the phone may not have as its first one. */
@Composable
fun appLocale(): Locale = Locale.forLanguageTag(stringResource(R.string.language_of_the_texts))
