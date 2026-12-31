package io.github.marciorf.openmic.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.options.Option
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import io.github.marciorf.openmic.permissions.missing

@Composable
fun GeneralSection(
    options: OptionsState,
    granted: Set<Permission>,
    /** The one whose screen this phone did not open. */
    notOpened: Permission?,
    onSounds: (Boolean) -> Unit,
    onPermission: (Permission) -> Unit,
) {
    if (options is OptionsState.Ready) {
        SwitchRow(stringResource(R.string.general_sounds), options.settings.sounds, onSounds)
    }
    Status {
        if (options is OptionsState.Unreadable) Warning(stringResource(R.string.general_unreadable))
        if ((options as? OptionsState.Ready)?.failed == Option.SOUNDS) Warning(stringResource(R.string.general_failed))
    }
    Text(
        stringResource(R.string.permissions_title),
        Modifier.semantics { heading() },
        style = MaterialTheme.typography.titleSmall,
    )
    for (permission in Permission.entries) {
        PermissionRow(permission, permission in granted) { onPermission(permission) }
        Status { if (notOpened == permission) Warning(stringResource(R.string.permissions_not_opened)) }
    }
}

@Composable
private fun PermissionRow(permission: Permission, isGranted: Boolean, onOpen: () -> Unit) {
    val name = stringResource(permission.label)
    val action = stringResource(if (isGranted) R.string.permissions_open else R.string.permissions_allow)
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(name)
            Text(
                stringResource(if (isGranted) R.string.permissions_on else R.string.permissions_off),
                color = when {
                    isGranted -> MaterialTheme.colorScheme.primary
                    permission.isNeeded -> MaterialTheme.colorScheme.error
                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                },
                style = MaterialTheme.typography.bodyMedium,
            )
            Hint(stringResource(permission.hint))
        }
        OutlinedButton(onOpen, Modifier.semantics { contentDescription = "$action: $name" }) { Text(action) }
    }
}

/** For the title of the section. */
@Composable
fun generalSummary(options: OptionsState, granted: Set<Permission>): String {
    val missing = missing(granted).map { stringResource(it.label) }
    return listOfNotNull(
        (options as? OptionsState.Ready)?.let {
            stringResource(if (it.settings.sounds) R.string.general_summary_sounds_on else R.string.general_summary_sounds_off)
        },
        if (missing.isEmpty()) {
            stringResource(R.string.general_summary_allowed)
        } else {
            stringResource(R.string.general_summary_missing, missing.joinToString())
        },
    ).joinToString(" · ")
}

private val Permission.label
    get() = when (this) {
        Permission.MICROPHONE -> R.string.permissions_microphone
        Permission.OVERLAY -> R.string.permissions_overlay
        Permission.ACCESSIBILITY -> R.string.permissions_accessibility
    }

private val Permission.hint
    get() = when (this) {
        Permission.MICROPHONE -> R.string.permissions_microphone_hint
        Permission.OVERLAY -> R.string.permissions_overlay_hint
        Permission.ACCESSIBILITY -> R.string.permissions_accessibility_hint
    }
