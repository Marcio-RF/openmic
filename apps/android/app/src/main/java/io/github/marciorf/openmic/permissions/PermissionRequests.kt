package io.github.marciorf.openmic.permissions

import android.Manifest
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** For a screen where the user changes a [Permission]. Make it together with the [activity]. */
class PermissionRequests(private val activity: ComponentActivity) {
    /** This phone has no screen for this permission. */
    var notOpened by mutableStateOf<Permission?>(null)
        private set

    private val microphone = activity.registerForActivityResult(RequestPermission()) { granted ->
        // After two refusals Android asks no more, and only its own screen can change it.
        if (!granted && !activity.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
            open(Permission.MICROPHONE)
        }
    }

    fun change(permission: Permission, isGranted: Boolean) {
        notOpened = null
        if (permission == Permission.MICROPHONE && !isGranted) {
            microphone.launch(Manifest.permission.RECORD_AUDIO)
        } else {
            open(permission)
        }
    }

    /** The page of the app in Android, where the user unlocks what the [permission] needs. */
    fun openPageOfApp(permission: Permission) {
        notOpened = permission.takeUnless { activity.openFirstOf(listOf(SystemScreen.APP, SystemScreen.SETTINGS)) }
    }

    private fun open(permission: Permission) {
        notOpened = permission.takeUnless { activity.openFirstOf(it.screens) }
    }
}
