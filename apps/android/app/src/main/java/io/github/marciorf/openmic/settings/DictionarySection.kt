package io.github.marciorf.openmic.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.dictionary.DictionaryFiles
import io.github.marciorf.openmic.dictionary.DictionaryFilesState
import io.github.marciorf.openmic.dictionary.DictionaryImport
import io.github.marciorf.openmic.dictionary.FileOutcome
import io.github.marciorf.openmic.dictionary.ImportRefusal
import io.github.marciorf.openmic.dictionary.StoredTerms
import io.github.marciorf.openmic.dictionary.Term
import io.github.marciorf.openmic.dictionary.TermList
import io.github.marciorf.openmic.dictionary.TermListState
import io.github.marciorf.openmic.dictionary.TermProblem
import io.github.marciorf.openmic.dictionary.TermRefusal
import io.github.marciorf.openmic.dictionary.inOrderOf
import io.github.marciorf.openmic.dictionary.recentlyLearned
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Many more would hide the rest of the page. */
private const val MOST_REFUSED = 20

/** The Dicionário. The two are null until the screen is connected to the service. */
@Composable
fun dictionarySection(terms: TermList?, files: DictionaryFiles?, picker: DictionaryPicker): Section {
    picker.GiveTo(files)
    val state = terms?.state?.collectAsState()?.value ?: TermListState()
    return Section(SectionId.DICTIONARY, stringResource(R.string.dictionary_title), summary(state.stored)) {
        if (terms != null && files != null) DictionarySection(terms, state, files, picker)
    }
}

@Composable
private fun summary(stored: StoredTerms): String = when (stored) {
    StoredTerms.Loading -> stringResource(R.string.dictionary_loading)
    StoredTerms.Unreadable -> stringResource(R.string.dictionary_summary_unreadable)
    is StoredTerms.Read -> {
        val count = stored.terms.size
        val learned = remember(stored) { stored.terms.recentlyLearned().size }
        // Portuguese has no plural of its own for zero.
        if (count == 0) {
            stringResource(R.string.dictionary_summary_none)
        } else {
            val all = pluralStringResource(R.plurals.dictionary_summary_terms, count, count)
            if (learned == 0) all else stringResource(
                R.string.dictionary_summary_both,
                all,
                pluralStringResource(R.plurals.dictionary_summary_learned, learned, learned),
            )
        }
    }
}

@Composable
private fun DictionarySection(list: TermList, state: TermListState, files: DictionaryFiles, picker: DictionaryPicker) {
    val filesState by files.state.collectAsState()
    val spellingField = remember { FocusRequester() }
    // An import may change the Termo that would be in the form.
    val canChange = !state.busy && filesState.running == null
    val stored = (state.stored as? StoredTerms.Read)?.terms

    if (stored != null) {
        Muted(stringResource(R.string.dictionary_intro))
        TermForm(list, state, spellingField)
    }
    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        when (state.stored) {
            StoredTerms.Loading -> Muted(stringResource(R.string.dictionary_loading))
            StoredTerms.Unreadable -> Warning(stringResource(R.string.dictionary_unreadable))
            is StoredTerms.Read -> Unit
        }
        state.problem?.let { Warning(textOf(it)) }
    }
    if (stored == null) return

    val onEdit: (String) -> Unit = {
        list.edit(it)
        // The form may be far above the list, and the page follows the focus.
        spellingField.requestFocus()
    }
    val onRemove: (String) -> Unit = { list.remove(it) }
    Title(stringResource(R.string.dictionary_learned))
    Muted(stringResource(R.string.dictionary_learned_hint))
    val learned = remember(stored) { stored.recentlyLearned() }
    for (term in learned) TermRow(term, canChange, onEdit, onRemove)

    Title(stringResource(R.string.dictionary_all))
    if (stored.isEmpty()) Muted(stringResource(R.string.dictionary_empty)) else AllTerms(stored, canChange, onEdit, onRemove)

    FilesPart(filesState, isEmpty = stored.isEmpty(), isEditing = state.editing != null, picker)
}

@Composable
private fun TermForm(list: TermList, state: TermListState, spellingField: FocusRequester) {
    // The Dicionário has names, which a keyboard would correct.
    val asWritten = KeyboardOptions(autoCorrectEnabled = false)
    Title(state.editing?.let { stringResource(R.string.dictionary_edit_term, it) } ?: stringResource(R.string.dictionary_new_term))
    OutlinedTextField(
        list.draft.spelling,
        { list.write(list.draft.copy(spelling = it)) },
        Modifier.fillMaxWidth().focusRequester(spellingField),
        label = { Text(stringResource(R.string.dictionary_spelling)) },
        keyboardOptions = asWritten.copy(imeAction = ImeAction.Next),
        singleLine = true,
    )
    OutlinedTextField(
        list.draft.heardForms,
        { list.write(list.draft.copy(heardForms = it)) },
        Modifier.fillMaxWidth(),
        label = { Text(stringResource(R.string.dictionary_heard_forms)) },
        supportingText = { Text(stringResource(R.string.dictionary_heard_forms_hint)) },
        keyboardOptions = asWritten,
        minLines = 2,
        maxLines = 6,
    )
    Buttons {
        Button({ list.save() }, enabled = !state.busy) {
            Text(stringResource(if (state.editing == null) R.string.dictionary_add else R.string.dictionary_save))
        }
        if (state.editing != null) {
            OutlinedButton(list::cancelEdit, enabled = !state.busy) { Text(stringResource(R.string.dictionary_cancel)) }
        }
    }
}

/** It scrolls inside of the page, and only makes what shows: there may be thousands. */
@Composable
private fun AllTerms(stored: List<Term>, canChange: Boolean, onEdit: (String) -> Unit, onRemove: (String) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    // Not in the thread of the screen, which shows the list from before meanwhile.
    val sorted by produceState(emptyList<Term>(), stored, locale) {
        value = withContext(Dispatchers.Default) { stored.inOrderOf(locale) }
    }
    // Always some of the page around it, to scroll past it.
    val most = with(LocalDensity.current) { (LocalWindowInfo.current.containerSize.height / 2).toDp() }
    LazyColumn(Modifier.heightIn(max = most)) {
        items(sorted) { TermRow(it, canChange, onEdit, onRemove) }
    }
}

@Composable
private fun TermRow(term: Term, canChange: Boolean, onEdit: (String) -> Unit, onRemove: (String) -> Unit) {
    val (spelling, heardForms) = term
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(spelling, style = MaterialTheme.typography.bodyLarge)
            if (heardForms.isNotEmpty()) {
                Muted(stringResource(R.string.dictionary_heard_forms_of, heardForms.joinToString(", ")))
            }
        }
        IconButton({ onEdit(spelling) }, enabled = canChange) {
            Icon(painterResource(R.drawable.ic_edit), stringResource(R.string.dictionary_edit_one, spelling))
        }
        IconButton({ onRemove(spelling) }, enabled = canChange) {
            Icon(painterResource(R.drawable.ic_delete), stringResource(R.string.dictionary_remove_one, spelling))
        }
    }
}

@Composable
private fun FilesPart(state: DictionaryFilesState, isEmpty: Boolean, isEditing: Boolean, picker: DictionaryPicker) {
    val name = stringResource(R.string.dictionary_file_name)
    val isFree = state.running == null
    Title(stringResource(R.string.dictionary_files))
    Muted(stringResource(R.string.dictionary_files_intro))
    Buttons {
        OutlinedButton({ picker.export(name) }, enabled = isFree && !isEmpty) { Text(stringResource(R.string.dictionary_export)) }
        // A Termo in the form would replace what the import gave it.
        OutlinedButton(picker::import, enabled = isFree && !isEditing) { Text(stringResource(R.string.dictionary_import)) }
    }
    if (isEditing) Muted(stringResource(R.string.dictionary_finish_edit))
    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        when (state.running) {
            DictionaryFilesState.Running.EXPORT -> Text(stringResource(R.string.dictionary_exporting))
            DictionaryFilesState.Running.IMPORT -> Text(stringResource(R.string.dictionary_importing))
            null -> state.outcome?.let { Outcome(it) }
        }
    }
}

@Composable
private fun Outcome(outcome: FileOutcome) = when (outcome) {
    FileOutcome.Exported -> Good(stringResource(R.string.dictionary_exported))
    FileOutcome.NotExported -> Warning(stringResource(R.string.dictionary_not_exported))
    FileOutcome.NotOpened -> Warning(stringResource(R.string.dictionary_not_opened))
    FileOutcome.TooLarge -> Warning(stringResource(R.string.dictionary_file_too_large))
    FileOutcome.NotImported -> Warning(stringResource(R.string.dictionary_not_imported))
    DictionaryImport.Invalid -> Warning(stringResource(R.string.dictionary_file_invalid))
    DictionaryImport.NewerVersion -> Warning(stringResource(R.string.dictionary_file_newer))
    is DictionaryImport.Imported -> WhatCameIn(outcome)
}

@Composable
private fun WhatCameIn(imported: DictionaryImport.Imported) {
    val (added, joined, unchanged, refused) = imported
    Column {
        // Portuguese has no plural of its own for zero.
        Good(
            if (added == 0) stringResource(R.string.dictionary_added_none)
            else pluralStringResource(R.plurals.dictionary_added, added, added),
        )
        if (joined > 0) Good(pluralStringResource(R.plurals.dictionary_joined, joined, joined))
        if (unchanged > 0) Good(pluralStringResource(R.plurals.dictionary_unchanged, unchanged, unchanged))
        if (refused.isNotEmpty()) {
            Warning(pluralStringResource(R.plurals.dictionary_refused, refused.size, refused.size))
            for (each in refused.take(MOST_REFUSED)) Text(textOf(each))
            val hidden = refused.size - MOST_REFUSED
            if (hidden > 0) Text(pluralStringResource(R.plurals.dictionary_refused_more, hidden, hidden))
        }
    }
}

@Composable
private fun textOf(problem: TermProblem): String = when (problem) {
    TermProblem.Failed -> stringResource(R.string.dictionary_failed)
    TermRefusal.NoSpelling -> stringResource(R.string.dictionary_no_spelling)
    is TermRefusal.RepeatedSpelling -> stringResource(R.string.dictionary_repeated_spelling, problem.spelling)
    is TermRefusal.SpellingIsHeardForm -> stringResource(R.string.dictionary_spelling_is_heard_form, problem.spelling)
    is TermRefusal.CommonWord -> stringResource(R.string.dictionary_common_word, problem.heardForm)
    is TermRefusal.HeardFormTaken -> stringResource(R.string.dictionary_heard_form_taken, problem.heardForm, problem.spelling)
    TermRefusal.NotFound -> stringResource(R.string.dictionary_not_found)
}

@Composable
private fun textOf(refused: ImportRefusal): String {
    val spelling = refused.spelling
    return when (val refusal = refused.refusal) {
        is TermRefusal.SpellingIsHeardForm ->
            stringResource(R.string.dictionary_refused_spelling_is_heard_form, spelling, refusal.spelling)
        is TermRefusal.CommonWord -> stringResource(R.string.dictionary_refused_common_word, refusal.heardForm, spelling)
        is TermRefusal.HeardFormTaken ->
            stringResource(R.string.dictionary_refused_heard_form_taken, refusal.heardForm, spelling, refusal.spelling)
        // An import joins a repeated spelling, and looks for no Termo.
        TermRefusal.NoSpelling, is TermRefusal.RepeatedSpelling, TermRefusal.NotFound ->
            stringResource(R.string.dictionary_refused_no_spelling)
    }
}

/** In one row, or in more if the letters are large. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Buttons(content: @Composable () -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) { content() }

@Composable
private fun Title(text: String) = Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)

@Composable
private fun Muted(text: String) =
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)

@Composable
private fun Good(text: String) = Text(text, color = MaterialTheme.colorScheme.primary)

@Composable
private fun Warning(text: String) = Text(text, color = MaterialTheme.colorScheme.error)
