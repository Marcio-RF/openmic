package io.github.marciorf.openmic.dictionary

import io.github.marciorf.openmic.core.coreJson
import io.github.marciorf.openmic.dictionary.CoreWithTerms.Companion.DAMAGED
import io.github.marciorf.openmic.dictionary.CoreWithTerms.Companion.test
import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the real core, whose answers it has to understand. */
class TermListTest {
    @Test
    fun `a new Termo goes in with a Forma ouvida for each line, and leaves the form empty`() = test {
        list.write(Draft("Kaelith", "caelite\n\n kai  lite, sim "))
        list.save().join()

        assertEquals(listOf(Term("Kaelith", listOf("caelite", "kai lite, sim"), Term.Origin.MANUAL)), terms)
        assertEquals(TermListState(list.state.value.stored), list.state.value)
        assertEquals(Draft(), list.draft)
    }

    @Test
    fun `what is stored shows at the start, with what was learned`() = test {
        storage.stored["dictionary"] = coreJson.parseToJsonElement(
            """{ "version": 1, "data": { "terms": [
              { "spelling": "Vortana", "heardForms": ["vortena"], "origin": "learned", "lastUsedAt": 5 }
            ] } }""",
        )
        list.reload().join()

        assertEquals(listOf(Term("Vortana", listOf("vortena"), Term.Origin.LEARNED)), terms)
    }

    @Test
    fun `each refusal of the core is told, and the form keeps what was written`() = test {
        add("Kaelith", "caelite")
        for ((draft, refusal) in listOf(
            Draft(" ", "caelite") to TermRefusal.NoSpelling,
            Draft("kaelith") to TermRefusal.RepeatedSpelling("Kaelith"),
            Draft("Caelite") to TermRefusal.SpellingIsHeardForm("Kaelith"),
            Draft("Vortana", "vortena\ncasa") to TermRefusal.CommonWord("casa"),
            Draft("Vortana", "caelite") to TermRefusal.HeardFormTaken("caelite", "Kaelith"),
        )) {
            list.write(draft)
            list.save().join()

            assertEquals(refusal, list.state.value.problem)
            assertEquals(draft, list.draft)
            assertEquals(listOf("Kaelith"), spellings)
        }
    }

    @Test
    fun `an edit puts the Termo in the form, and changes that one`() = test {
        add("Kaelith", "caelite", "kai lite")
        add("OpenMic")

        list.edit("Kaelith")
        assertEquals("Kaelith", list.state.value.editing)
        assertEquals(Draft("Kaelith", "caelite\nkai lite"), list.draft)
        list.write(Draft("Kaelyth", "kai lite"))
        list.save().join()

        assertEquals(listOf("Kaelyth", "OpenMic"), spellings)
        assertEquals(listOf("kai lite"), terms!![0].heardForms)
        assertEquals(null, list.state.value.editing)
        assertEquals(Draft(), list.draft)
    }

    @Test
    fun `an edit that is cancelled changes nothing, and a new one takes a refusal away`() = test {
        add("Kaelith")
        add("Kaelith")
        list.edit("Kaelith")
        assertEquals(null, list.state.value.problem)
        list.write(Draft("Other"))

        list.cancelEdit()

        assertEquals(null, list.state.value.editing)
        assertEquals(Draft(), list.draft)
        assertEquals(listOf("Kaelith"), spellings)
    }

    @Test
    fun `a Termo that was removed meanwhile can still go in again from the form`() = test {
        add("Kaelith")
        list.edit("Kaelith")
        storage.stored.remove("dictionary")
        list.write(Draft("Kaelyth"))

        list.save().join()

        assertEquals(TermListState(StoredTerms.Read(emptyList()), problem = TermRefusal.NotFound), list.state.value)
        assertEquals(Draft("Kaelyth"), list.draft)
        list.save().join()
        assertEquals(listOf("Kaelyth"), spellings)
    }

    @Test
    fun `a removal leaves the others, and the form only if it had another Termo`() = test {
        for (spelling in listOf("Kaelith", "Vortana", "OpenMic")) add(spelling)
        list.edit("Kaelith")

        list.remove("Vortana").join()
        assertEquals(listOf("Kaelith", "OpenMic"), spellings)
        assertEquals("Kaelith", list.state.value.editing)
        assertEquals(Draft("Kaelith"), list.draft)

        list.remove("Kaelith").join()
        assertEquals(listOf("OpenMic"), spellings)
        assertEquals(null, list.state.value.editing)
        assertEquals(Draft(), list.draft)
    }

    @Test
    fun `a change that could not be stored is told, and only its types go to the log`() = test {
        add("OpenMic")
        storage.isFull = true
        add("Kaelith", "caelite")

        assertEquals(TermProblem.Failed, list.state.value.problem)
        assertEquals(Draft("Kaelith", "caelite"), list.draft)
        assertEquals(listOf("OpenMic"), spellings)
        assertEquals(listOf("The Dicionário could not be changed: CoreException(java.io.IOException)"), log)
        storage.isFull = false
        list.save().join()
        assertEquals(null, list.state.value.problem)
    }

    @Test
    fun `a Dicionário that cannot be read is told, and shows once it can`() = test(DAMAGED) {
        assertEquals(StoredTerms.Unreadable, list.state.value.stored)
        assertEquals(1, log.size)

        storage.stored.remove("dictionary")
        list.reload().join()

        assertEquals(StoredTerms.Read(emptyList()), list.state.value.stored)
    }

    @Test
    fun `a reload shows what something else changed, and keeps the form`() = test {
        add("Kaelith", "caelite")
        list.edit("Kaelith")
        list.write(Draft("Kaelyth", "half wri"))
        call("addTerm", coreJson.parseToJsonElement("""{ "spelling": "Vortana", "heardForms": [] }"""))

        list.reload().join()

        assertEquals(listOf("Kaelith", "Vortana"), spellings)
        assertEquals("Kaelith", list.state.value.editing)
        assertEquals(Draft("Kaelyth", "half wri"), list.draft)
    }

    @Test
    fun `a slow read does not put back what was there before a change`() = test {
        val slow = CompletableDeferred<Unit>()
        held["dictionary"] = slow
        val reading = list.reload()
        while (calls.size < 2) yield()
        held.remove("dictionary")
        // For the core to answer the read, before the change.
        delay(200)
        add("Kaelith")

        slow.complete(Unit)
        reading.join()

        assertEquals(listOf("Kaelith"), spellings)
    }

    @Test
    fun `of two reads, the last one that began has the last word`() = test {
        val slow = CompletableDeferred<Unit>()
        held["dictionary"] = slow
        val reading = list.reload()
        while (calls.size < 2) yield()
        delay(200)
        held.remove("dictionary")
        call("addTerm", coreJson.parseToJsonElement("""{ "spelling": "Vortana", "heardForms": [] }"""))
        list.reload().join()

        slow.complete(Unit)
        reading.join()

        assertEquals(listOf("Vortana"), spellings)
    }

    @Test
    fun `while a change is on its way, a second touch does nothing`() = test {
        add("Kaelith")
        val answer = CompletableDeferred<Unit>()
        held["addTerm"] = answer
        list.write(Draft("Vortana"))
        val saving = list.save()
        list.state.first { it.busy }

        list.save().join()
        list.remove("Kaelith").join()
        list.edit("Kaelith")

        assertEquals(null, list.state.value.editing)
        answer.complete(Unit)
        saving.join()
        assertEquals(listOf("Kaelith", "Vortana"), spellings)
        assertEquals(2, calls.count { it == "addTerm" })
        assertTrue("$calls", "removeTerm" !in calls)
    }

    @Test
    fun `a text that is far too long to draw is cut, and never inside of a character`() {
        assertEquals("a".repeat(1_000), "a".repeat(1_000).toShow())
        assertEquals("a".repeat(1_000) + "…", "a".repeat(1_001).toShow())
        assertEquals("a".repeat(999) + "…", ("a".repeat(999) + "🎤").toShow())
    }

    @Test
    fun `the last 10 that were learned come with the newest first`() {
        val learned = (1..12).map { Term("Vortana $it", emptyList(), Term.Origin.LEARNED) }
        val terms = learned.flatMap { listOf(it, Term("by hand ${it.spelling}", emptyList(), Term.Origin.MANUAL)) }

        assertEquals((12 downTo 3).map { "Vortana $it" }, terms.recentlyLearned().map { it.spelling })
    }

    @Test
    fun `all of them come in the alphabetical order of the language`() {
        val terms = listOf("Zeta", "Órion", "openMic", "Ovo", "Ana").map { Term(it, emptyList(), Term.Origin.MANUAL) }

        val sorted = terms.inOrderOf(Locale.forLanguageTag("pt-BR")).map { it.spelling }

        assertEquals(listOf("Ana", "openMic", "Órion", "Ovo", "Zeta"), sorted)
    }
}
