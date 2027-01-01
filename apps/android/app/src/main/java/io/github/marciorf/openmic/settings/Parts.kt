package io.github.marciorf.openmic.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import java.util.Locale

// What the sections have in common.

/** The language of the texts of the app, which the phone may not have as its first one. */
@Composable
fun appLocale(): Locale = Locale.forLanguageTag(stringResource(R.string.language_of_the_texts))

/** The whole line is the switch. It shows [isOn], and not where the user moved it to. */
@Composable
fun SwitchRow(label: String, isOn: Boolean, onChange: (Boolean) -> Unit, hint: String? = null) {
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(isOn, role = Role.Switch, onValueChange = onChange)
            .heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label)
            if (hint != null) Hint(hint)
        }
        Switch(isOn, onCheckedChange = null)
    }
}

/** Of a part of a section. */
@Composable
fun Title(text: String, style: TextStyle = MaterialTheme.typography.titleSmall) =
    Text(text, Modifier.semantics { heading() }, style = style)

@Composable
fun Hint(text: String) = Text(
    text,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
    style = MaterialTheme.typography.bodySmall,
)

@Composable
fun Warning(text: String) = Text(text, color = MaterialTheme.colorScheme.error)

/** A screen reader says what comes up in it. It has to be there before. */
@Composable
fun Status(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.semantics { liveRegion = LiveRegionMode.Polite }, content = content)
