package io.github.marciorf.openmic

import io.github.marciorf.openmic.dictation.AndroidMicrophone
import io.github.marciorf.openmic.dictation.Microphone
import okhttp3.OkHttpClient

/*
 * What the variants of the app have different: `src/fake` has the other version
 * of this file, for the emulator. This one is of all the variants that a user
 * can have.
 */

fun httpClient() = OkHttpClient()

fun microphone(): Microphone = AndroidMicrophone()
