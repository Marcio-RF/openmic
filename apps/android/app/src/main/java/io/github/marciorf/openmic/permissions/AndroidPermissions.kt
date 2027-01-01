package io.github.marciorf.openmic.permissions

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.marciorf.openmic.FieldService

/** Android tells nobody when the user changes one, so this looks again each time that the user comes back to the app. */
@Composable
fun grantedPermissions(): Set<Permission> {
    val context = LocalContext.current
    var granted by remember { mutableStateOf(context.grantedInAndroid()) }
    LifecycleResumeEffect(context) {
        granted = context.grantedInAndroid()
        onPauseOrDispose {}
    }
    // This one says it by itself, a moment after the user turns it on.
    val hasService by FieldService.enabled.collectAsState()
    return if (hasService) granted + Permission.ACCESSIBILITY else granted
}

private fun Context.grantedInAndroid(): Set<Permission> = buildSet {
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) add(Permission.MICROPHONE)
    if (Settings.canDrawOverlays(this@grantedInAndroid)) add(Permission.OVERLAY)
}

/** Opens where the user changes the [permission]. It also works from a service. False if this phone opened nothing. */
fun Context.openScreenOf(permission: Permission): Boolean = firstThatOpens(permission.screens) { startActivity(it.intent(this)) }

private fun SystemScreen.intent(context: Context): Intent {
    val app = Uri.fromParts("package", context.packageName, null)
    return when (this) {
        // From Android 11 on, it opens the list of all apps.
        SystemScreen.OVERLAY -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, app)
        SystemScreen.ACCESSIBILITY -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        SystemScreen.APP -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
        SystemScreen.SETTINGS -> Intent(Settings.ACTION_SETTINGS)
    }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
