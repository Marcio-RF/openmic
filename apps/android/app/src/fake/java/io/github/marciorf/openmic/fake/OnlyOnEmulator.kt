package io.github.marciorf.openmic.fake

import android.app.Activity
import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.IBinder
import android.view.Gravity
import android.widget.TextView
import androidx.core.app.AppComponentFactory
import io.github.marciorf.openmic.R
import io.github.marciorf.openmic.core.AppLog

/**
 * Android makes every screen and service of the app through this. Outside an
 * emulator it gets others in their place, which do nothing but say why: the
 * address of the fake Groq could be of any computer of the network there.
 */
class OnlyOnEmulator : AppComponentFactory() {
    override fun instantiateActivityCompat(loader: ClassLoader, name: String, intent: Intent?): Activity =
        if (onEmulator) super.instantiateActivityCompat(loader, name, intent) else RefusedActivity()

    override fun instantiateServiceCompat(loader: ClassLoader, name: String, intent: Intent?): Service =
        if (onEmulator) super.instantiateServiceCompat(loader, name, intent) else RefusedService()
}

private fun logRefusal() =
    AppLog.error("This variant talks to a fake Groq, without encryption, and only runs on an emulator")

class RefusedActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        logRefusal()
        setContentView(
            TextView(this).apply {
                setText(R.string.fake_refused)
                // Away from the bars of Android, which are over the screen.
                gravity = Gravity.CENTER
                textSize = 20f
            },
        )
    }
}

class RefusedService : Service() {
    override fun onCreate() {
        super.onCreate()
        logRefusal()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
