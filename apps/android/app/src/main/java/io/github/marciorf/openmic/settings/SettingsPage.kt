package io.github.marciorf.openmic.settings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R

enum class SectionId { GENERAL, GROQ_KEY, LANGUAGES, DICTIONARY, HISTORY }

/** The [summary] shows in the title, also while the section is closed. */
class Section(val id: SectionId, val title: String, val summary: String, val content: @Composable () -> Unit)

/** All the settings in one page. The section [needed] opens by itself. */
@Composable
fun SettingsPage(sections: List<Section>, needed: SectionId?, startRefused: Boolean) {
    var open by rememberSaveable { mutableStateOf(setOf(SectionId.GROQ_KEY)) }
    LaunchedEffect(needed) {
        if (needed != null) open = open + needed
    }
    Column(
        Modifier
            .safeDrawingPadding()
            // For `dev-check`, which finds the page and its sections by these tags.
            .semantics { testTagsAsResourceId = true }
            .testTag("settings-page")
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            stringResource(R.string.settings_title),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.headlineMedium,
        )
        if (startRefused) Text(stringResource(R.string.service_refused), color = MaterialTheme.colorScheme.error)
        for (section in sections) {
            val isOpen = section.id in open
            SectionCard(section, isOpen) { open = if (isOpen) open - section.id else open + section.id }
        }
    }
}

@Composable
private fun SectionCard(section: Section, isOpen: Boolean, onToggle: () -> Unit) {
    val state = stringResource(if (isOpen) R.string.settings_section_open else R.string.settings_section_closed)
    val turn by animateFloatAsState(if (isOpen) 180f else 0f)
    OutlinedCard(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .testTag(if (isOpen) "section-open" else "section-closed")
                .clickable(role = Role.Button, onClick = onToggle)
                .semantics { stateDescription = state }
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(section.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                Text(
                    section.summary,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            Icon(painterResource(R.drawable.ic_expand), contentDescription = null, Modifier.rotate(turn))
        }
        if (isOpen) {
            Column(
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) { section.content() }
        }
    }
}
