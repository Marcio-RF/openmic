package io.github.marciorf.openmic.dictation

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import io.github.marciorf.openmic.field.TextClipboard
import io.github.marciorf.openmic.permissions.Permission
import io.github.marciorf.openmic.permissions.openScreenOf
import io.github.marciorf.openmic.settings.SettingsActivity

/** What a Ditado needs of Android, over any app. [context] is the Accessibility Service, which may open a screen from there. */
class AndroidDictation(
    private val context: Context,
    private val hasSavedKey: suspend () -> Boolean,
    private val onRefused: () -> Unit,
    private val findField: () -> OriginField?,
    private val clipboard: TextClipboard,
    private val soundsOn: () -> Boolean,
    private val sounds: AndroidSounds,
) : DictationPlatform {
    override suspend fun hasKey(): Boolean = hasSavedKey()

    override fun onKeyRefused() = onRefused()

    override fun openKeySettings() = context.startActivity(SettingsActivity.groqKeyIntent(context))

    override fun mayRecord(): Boolean =
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    // With the permission there is nothing to ask, and the user may still want to look at it.
    override fun openMicrophoneSettings() {
        if (mayRecord()) context.openScreenOf(Permission.MICROPHONE) else context.startActivity(SettingsActivity.microphoneIntent(context))
    }

    override val hasSounds get() = soundsOn()

    override fun play(sound: Sound) = sounds.play(sound)

    override fun fieldInFocus(): OriginField? = findField()

    override fun copy(text: String) = clipboard.put(text)
}
