package io.github.marciorf.openmic

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FieldServiceFlagsTest {
    /** With that flag, the shortcut of Android only calls the service, and does not turn it off. The first use explains the shortcut. */
    @Test
    fun `the shortcut of the volume keys can turn the service off`() {
        val service = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/xml/field_service.xml")).documentElement

        val flags = service.getAttribute("android:accessibilityFlags").split('|')

        // It reads the real flags.
        assertTrue("$flags", "flagRetrieveInteractiveWindows" in flags)
        assertFalse("$flags", "flagRequestAccessibilityButton" in flags)
    }
}
