package io.github.marciorf.openmic.field

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle

/** The only place that puts a text in the clipboard, always marked as sensitive: Android does not show it, and keyboards should not keep it. */
class TextClipboard(context: Context) {
    private val clipboard = context.getSystemService(ClipboardManager::class.java)

    fun put(text: String) {
        val clip = ClipData.newPlainText(null, text)
        // The value of ClipDescription.EXTRA_IS_SENSITIVE, which is older than the constant.
        clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
        clipboard.setPrimaryClip(clip)
    }
}
