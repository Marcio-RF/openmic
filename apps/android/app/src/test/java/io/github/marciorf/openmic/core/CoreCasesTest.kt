package io.github.marciorf.openmic.core

import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.junit.runners.Parameterized.Parameters

/** Runs every case of `packages/core/cases`, as Vitest does. */
@RunWith(Parameterized::class)
class CoreCasesTest(private val file: File) {
    @Test
    fun run() = runBlocking {
        // A field that this runner does not know is an error, not a skipped check.
        val case = Json.decodeFromString<CoreCase>(file.readText())
        assertEquals(case.expect, runCase(coreBundle, case))
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun files(): List<Array<Any>> {
            check(coreCases.isNotEmpty()) { "No cases of the core found" }
            return coreCases.map { arrayOf(NamedFile(it)) }
        }
    }
}

/** Named in the test report without the folder. */
private class NamedFile(file: File) : File(file.path) {
    override fun toString(): String = name
}
