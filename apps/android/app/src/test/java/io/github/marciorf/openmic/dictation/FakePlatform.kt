package io.github.marciorf.openmic.dictation

/** A field, a clipboard and a key in memory, where all works. */
class FakePlatform : DictationPlatform {
    val events = mutableListOf<String>()
    val sounds = mutableListOf<Sound>()
    var hasKey: suspend () -> Boolean = { true }
    var mayRecord = true
    var field: FakeField? = FakeField()
    var copy: (String) -> Unit = {}
    override var hasSounds = true

    override suspend fun hasKey() = hasKey.invoke()

    var timesKeyRefused = 0
        private set

    override fun onKeyRefused() {
        timesKeyRefused++
    }

    override fun openKeySettings() {
        events += "open key settings"
    }

    override fun mayRecord() = mayRecord

    override fun openMicrophoneSettings() {
        events += "open microphone settings"
    }

    override fun play(sound: Sound) {
        sounds += sound
    }

    override fun fieldInFocus() = field

    override fun copy(text: String) {
        copy.invoke(text)
        events += "copy $text"
    }

    inner class FakeField(private val isSecret: Boolean = false) : OriginField {
        var insert: suspend (String) -> Boolean = { true }
        var timesUsed = 0
            private set

        override fun isSecret() = isSecret

        override suspend fun insert(text: String): Boolean {
            timesUsed++
            events += "insert $text"
            return insert.invoke(text)
        }
    }
}
