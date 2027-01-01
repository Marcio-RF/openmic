package io.github.marciorf.openmic.firstuse

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.marciorf.openmic.CoreService
import io.github.marciorf.openmic.ServiceActivity
import io.github.marciorf.openmic.groqkey.GroqKeyState
import io.github.marciorf.openmic.history.HistoryState
import io.github.marciorf.openmic.options.OptionsState
import io.github.marciorf.openmic.permissions.Permission
import io.github.marciorf.openmic.permissions.PermissionRequests
import io.github.marciorf.openmic.permissions.grantedPermissions
import kotlinx.serialization.json.Json

/** Takes the user from the install to the first Ditado, one step for each screen. */
class FirstUseActivity : ServiceActivity() {
    private var firstUse by mutableStateOf(FirstUse())

    private val permissions = PermissionRequests(this)

    /** Not over the first step, before the user knows what the app is. */
    override val asksForNotifications get() = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        firstUse = savedInstanceState?.getString(FIRST_USE)?.let { Json.decodeFromString(it) } ?: startOf(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        firstUse = startOf(intent)
    }

    private fun startOf(intent: Intent) = if (intent.action == MICROPHONE) FirstUse.AT_MICROPHONE else FirstUse()

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(FIRST_USE, Json.encodeToString(firstUse))
    }

    override fun onResume() {
        super.onResume()
        firstUse = firstUse.isInFront()
    }

    /** The language of the phone may have changed. */
    override fun onService(service: CoreService) {
        service.options.reload()
    }

    private fun goOn() {
        val next = firstUse.next() ?: return leave()
        firstUse = next
        if (next.step == Step.DONE) askForNotifications()
    }

    private fun goBack() {
        firstUse = firstUse.previous() ?: return leave()
    }

    private fun leave() {
        // The settings may be under this screen, and the user came from another app.
        if (firstUse.isFromError) moveTaskToBack(true)
        finish()
    }

    private fun openAccessibility() {
        permissions.change(Permission.ACCESSIBILITY, isGranted = false)
        if (permissions.notOpened == null) firstUse = firstUse.goesToAccessibility()
    }

    @Composable
    override fun Content() {
        val step = firstUse.step
        val options = service?.options?.state?.collectAsState()?.value ?: OptionsState.Loading
        val history = service?.history?.state?.collectAsState()?.value ?: HistoryState()
        val key = service?.groqKey?.state?.collectAsState()?.value ?: GroqKeyState(busy = true)
        val granted = grantedPermissions()
        BackHandler(onBack = ::goBack)
        LaunchedEffect(step, service) {
            // Also if the user never touches the last button.
            if (step == Step.DONE) service?.options?.finishFirstUse()
        }
        LaunchedEffect(step, key) {
            if (step == Step.GROQ_KEY && key.isToCheck()) service?.groqKey?.check()
        }
        FirstUsePage(
            step,
            isReady = step.isReady(key, granted),
            hasBack = firstUse.previous() != null || firstUse.isFromError,
            startRefused,
            onBack = ::goBack,
            onNext = ::goOn,
        ) {
            when (step) {
                Step.WELCOME -> WelcomeStep()
                Step.GROQ_KEY -> GroqKeyStep(key, onSave = { service?.groqKey?.save(it) }, onCheck = { service?.groqKey?.check() })
                Step.MICROPHONE -> MicrophoneStep(
                    isGranted = Permission.MICROPHONE in granted,
                    isFromError = firstUse.isFromError,
                    hasNotOpened = permissions.notOpened == Permission.MICROPHONE,
                    onAllow = { permissions.change(Permission.MICROPHONE, isGranted = false) },
                )
                Step.ACCESSIBILITY -> AccessibilityStep(
                    isGranted = Permission.ACCESSIBILITY in granted,
                    needsHelp = firstUse.needsHelpWithAccessibility,
                    hasRestrictedSettings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU,
                    hasNotOpened = permissions.notOpened == Permission.ACCESSIBILITY,
                    onOpen = ::openAccessibility,
                    onOpenApp = { permissions.openPageOfApp(Permission.ACCESSIBILITY) },
                )
                Step.LANGUAGE_AND_HISTORY -> LanguageAndHistoryStep(
                    options,
                    history,
                    onTurnHistory = { service?.history?.turnInFirstUse(it) },
                    onAnswer = { service?.history?.answer(it) },
                )
                Step.DONE -> DoneStep(granted)
            }
        }
    }

    companion object {
        private const val FIRST_USE = "first-use"

        private const val MICROPHONE = "io.github.marciorf.openmic.MICROPHONE"

        /** From the beginning. */
        fun intent(context: Context): Intent = Intent(context, FirstUseActivity::class.java)

        /** At the step of the microphone, after an error. It also works from a service. */
        fun microphoneIntent(context: Context): Intent =
            intent(context).setAction(MICROPHONE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
