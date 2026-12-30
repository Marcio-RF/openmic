package io.github.marciorf.openmic.settings

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.ServiceActivity
import io.github.marciorf.openmic.groqkey.GroqKeyState

/** The first screen of the app. */
class SettingsActivity : ServiceActivity() {
    /** The field of the key has to get the focus, because the user has no key that works. */
    private var keyNeeded by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not again when Android only makes the screen anew.
        if (savedInstanceState == null) keyNeeded = intent.action == GROQ_KEY
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == GROQ_KEY) keyNeeded = true
    }

    @Composable
    override fun Content() {
        val groqKey = service?.groqKey
        val keyState = groqKey?.state?.collectAsState()?.value ?: GroqKeyState(busy = true)
        SettingsPage(
            // In the order of the page.
            sections = listOf(
                Section(SectionId.GROQ_KEY, stringResource(R.string.groq_key_title), groqKeySummary(keyState)) {
                    GroqKeySection(
                        keyState,
                        focusField = keyNeeded,
                        onFieldFocused = { keyNeeded = false },
                        onSave = { groqKey?.save(it) },
                        onCheck = { groqKey?.check() },
                    )
                },
            ),
            needed = if (keyNeeded) SectionId.GROQ_KEY else null,
            startRefused = startRefused,
        )
    }

    companion object {
        private const val GROQ_KEY = "io.github.marciorf.openmic.GROQ_KEY"

        /** Opens the settings on the field of the key. It also works from a service. */
        fun groqKeyIntent(context: Context): Intent =
            Intent(context, SettingsActivity::class.java).setAction(GROQ_KEY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
