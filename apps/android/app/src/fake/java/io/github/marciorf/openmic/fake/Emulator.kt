package io.github.marciorf.openmic.fake

import android.os.Build

/** Whether this is the emulator of the Android SDK. */
val onEmulator get() = isEmulator(Build.HARDWARE, Build.PRODUCT)

/**
 * Both have to say so, and an emulator that says something else is refused. No
 * phone comes with these values, but who changes the system of one can write them.
 */
fun isEmulator(hardware: String?, product: String?): Boolean =
    hardware in listOf("ranchu", "goldfish") && product?.startsWith("sdk_") == true
