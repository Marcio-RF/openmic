package io.github.marciorf.openmic

import android.annotation.SuppressLint
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build

/**
 * This context with the texts in the language of the app. For a service: one
 * that starts after the user changes the language, in a process from before the
 * change, keeps the old one in its own resources (seen on Android 17). So this
 * asks Android each time.
 */
// The app is an APK, which always has all its languages.
@SuppressLint("AppBundleLocaleChanges")
fun Context.inAppLanguage(): Context {
    // Before, the language of an app is that of the phone.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return this
    val manager = getSystemService(LocaleManager::class.java)
    val locales = manager.applicationLocales.takeUnless { it.isEmpty } ?: manager.systemLocales
    if (locales == resources.configuration.locales) return this
    return createConfigurationContext(Configuration(resources.configuration).apply { setLocales(locales) })
}
