package io.github.marciorf.openmic.fake

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

class OnlyOnEmulatorTest {
    /** With a name that Android does not find, it only writes to the log, and the app runs anywhere. */
    @Test
    fun `the manifest names it in full, because Android does not complete this name`() {
        val manifest = File("src/fake/AndroidManifest.xml").readText()

        val name = Regex("""android:appComponentFactory="([^"]*)"""").find(manifest)?.groupValues?.get(1)

        assertEquals(OnlyOnEmulator::class.java.name, name)
    }
}
