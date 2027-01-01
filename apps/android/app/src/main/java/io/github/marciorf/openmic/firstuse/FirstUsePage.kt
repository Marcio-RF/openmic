package io.github.marciorf.openmic.firstuse

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.settings.Warning

/** One step. The [content] scrolls, and the buttons stay below it while there is room for both. */
@Composable
fun FirstUsePage(
    step: Step,
    isReady: Boolean,
    hasBack: Boolean,
    startRefused: Boolean,
    onBack: () -> Unit,
    onNext: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val title = stringResource(step.title)
    val progress = stringResource(R.string.first_use_step, step.ordinal + 1, Step.entries.size)
    val buttons = @Composable { Buttons(step, isReady, hasBack, onBack, onNext) }
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            // For `dev-check`, which finds the page and its button by these tags.
            .semantics { testTagsAsResourceId = true }
            .testTag("first-use-page")
            // A screen reader says it when the step changes.
            .semantics { paneTitle = "$progress: $title" },
    ) {
        // In landscape, or with the keyboard open on a small phone, they would leave no room for the step.
        val areButtonsFixed = maxHeight >= 480.dp
        Column {
            // Each step starts at its top.
            key(step) {
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Text(progress, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
                    if (startRefused) Warning(stringResource(R.string.service_refused))
                    content()
                    if (!areButtonsFixed) buttons()
                }
            }
            if (areButtonsFixed) Box(Modifier.padding(16.dp)) { buttons() }
        }
    }
}

@Composable
private fun Buttons(step: Step, isReady: Boolean, hasBack: Boolean, onBack: () -> Unit, onNext: () -> Unit) {
    // With a large font, the texts need the width.
    val padding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Dots(step)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (hasBack) {
                OutlinedButton(onBack, Modifier.weight(1f).heightIn(min = 48.dp), contentPadding = padding) {
                    Text(stringResource(R.string.first_use_back))
                }
            }
            Button(
                onNext,
                Modifier.weight(1f).heightIn(min = 48.dp).testTag("first-use-next"),
                enabled = isReady,
                contentPadding = padding,
            ) {
                Text(stringResource(if (step == Step.DONE) R.string.first_use_close else R.string.first_use_next))
            }
        }
    }
}

/** The text at the top says the same to a screen reader. */
@Composable
private fun Dots(step: Step) = Row(
    Modifier.fillMaxWidth().clearAndSetSemantics {},
    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
) {
    for (each in Step.entries) {
        val color = if (each == step) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant
        Box(Modifier.size(8.dp).background(color, CircleShape))
    }
}

private val Step.title
    get() = when (this) {
        Step.WELCOME -> R.string.first_use_welcome_title
        Step.GROQ_KEY -> R.string.groq_key_title
        Step.MICROPHONE -> R.string.permissions_microphone
        Step.ACCESSIBILITY -> R.string.permissions_accessibility
        Step.LANGUAGE_AND_HISTORY -> R.string.first_use_language_and_history_title
        Step.DONE -> R.string.first_use_done_title
    }
