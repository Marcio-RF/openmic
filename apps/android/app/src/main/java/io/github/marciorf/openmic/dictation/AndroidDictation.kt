package io.github.marciorf.openmic.dictation

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.widget.Toast
import androidx.annotation.StringRes
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.groqkey.GroqKey
import io.github.marciorf.openmic.settings.SettingsActivity

/** What a Ditado needs of Android, over any app. [context] is the Accessibility Service, which may open a screen from there. */
class AndroidDictation(
    private val context: Context,
    private val readKey: suspend () -> GroqKey?,
    private val insertInFocus: suspend (String) -> Boolean,
    private val soundsOn: () -> Boolean,
    private val sounds: AndroidSounds,
) : DictationPlatform {
    override suspend fun hasKey(): Boolean = readKey() != null

    override fun openKeySettings() = open(SettingsActivity.groqKeyIntent(context))

    override fun mayRecord(): Boolean =
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun askForMicrophone() = open(SettingsActivity.microphoneIntent(context))

    override val hasSounds get() = soundsOn()

    override fun play(sound: Sound) = sounds.play(sound)

    override suspend fun insert(text: String): Boolean = insertInFocus(text)

    override fun tell(problem: DictationProblem) = Toast.makeText(context, problem.text, Toast.LENGTH_LONG).show()

    private fun open(screen: Intent) = context.startActivity(screen)
}

private val DictationProblem.text: Int
    @StringRes get() = when (this) {
        DictationProblem.MICROPHONE -> R.string.dictation_microphone
        DictationProblem.RECORDING_FAILED -> R.string.dictation_recording_failed
        DictationProblem.NO_CONNECTION -> R.string.dictation_no_connection
        DictationProblem.RATE_LIMITED -> R.string.dictation_rate_limited
        DictationProblem.KEY_REFUSED -> R.string.dictation_key_refused
        DictationProblem.UNAVAILABLE -> R.string.dictation_unavailable
        DictationProblem.NOT_INSERTED -> R.string.dictation_not_inserted
    }
