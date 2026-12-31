package io.github.marciorf.openmic

import io.github.marciorf.openmic.dictation.AndroidMicrophone
import io.github.marciorf.openmic.dictation.Microphone
import io.github.marciorf.openmic.fake.InventedVoice
import io.github.marciorf.openmic.fake.ToFakeGroq
import io.github.marciorf.openmic.fake.onEmulator
import okhttp3.OkHttpClient

/* The version of `src/real` is that of the other variants. */

fun httpClient(): OkHttpClient = OkHttpClient.Builder().addInterceptor(ToFakeGroq(onEmulator)).build()

fun microphone(): Microphone = InventedVoice(AndroidMicrophone())
