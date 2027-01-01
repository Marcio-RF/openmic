package io.github.marciorf.openmic.permissions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionTest {
    @Test
    fun `a Ditado needs the microphone and the Accessibility Service, and nothing else`() {
        assertEquals(listOf(Permission.MICROPHONE, Permission.ACCESSIBILITY), missing(emptySet()))
        assertEquals(listOf(Permission.ACCESSIBILITY), missing(setOf(Permission.MICROPHONE)))
        assertEquals(emptyList<Permission>(), missing(setOf(Permission.MICROPHONE, Permission.ACCESSIBILITY)))
    }

    @Test
    fun `each permission opens its own screen of Android`() {
        val opened = Permission.entries.associateWith { permission ->
            buildList { firstThatOpens(permission.screens) { add(it) } }
        }

        val expected = mapOf(
            Permission.MICROPHONE to listOf(SystemScreen.APP),
            Permission.ACCESSIBILITY to listOf(SystemScreen.ACCESSIBILITY),
        )
        assertEquals(expected, opened)
    }

    @Test
    fun `on a phone without that screen, the next one opens`() {
        val tried = mutableListOf<SystemScreen>()

        val hasOpened = firstThatOpens(Permission.ACCESSIBILITY.screens) {
            tried += it
            if (it != SystemScreen.SETTINGS) throw SecurityException("not here")
        }

        assertTrue(hasOpened)
        assertEquals(listOf(SystemScreen.ACCESSIBILITY, SystemScreen.SETTINGS), tried)
    }

    @Test
    fun `a phone that opens none of them does not stop the app`() {
        for (permission in Permission.entries) {
            assertFalse(firstThatOpens(permission.screens) { throw IllegalStateException("no activity") })
        }
    }
}
