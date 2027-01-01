package io.github.marciorf.openmic.history

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.Documents
import io.github.marciorf.openmic.core.NOW
import io.github.marciorf.openmic.core.settingsIn
import io.github.marciorf.openmic.core.withRealCore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** With the real core, which stores the Histórico. */
class HistoryTest {
    private val documents = Documents()
    private val logged = mutableListOf<String>()
    private val copied = mutableListOf<String>()

    @Test
    fun `it has the Ditados of the core, the newest first, and none that is too old`() = withRealCore(documents) { core ->
        dictated(1 to NOW - 8 * DAY, 2 to NOW - 2, 3 to NOW - 1)
        val history = history(core)
        assertEquals(HistoryState(), history.state.value)

        history.reload().join()

        val newest = HistoryItem(3, NOW - 1, "Final 3.", "raw 3", "pt", cleaned = true)
        assertEquals(newest, items(history)?.first())
        assertEquals(listOf(3L, 2L), ids(history))
    }

    @Test
    fun `a Ditado that came after shows when it is read again`() = withRealCore(documents) { core ->
        val history = history(core)
        history.reload().join()
        assertEquals(emptyList<Long>(), ids(history))
        dictated(1 to NOW)

        history.reload().join()

        assertEquals(listOf(1L), ids(history))
    }

    @Test
    fun `an older read that takes longer does not replace a newer one`() = withRealCore(documents) { core ->
        dictated(1 to NOW)
        val old = core.call("history")
        val first = CompletableDeferred<JsonElement>()
        val answers = ArrayDeque(listOf(suspend { first.await() }, suspend { Json.parseToJsonElement("[]") }))
        val history = History(this, logged::add, { _, _ -> answers.removeFirst()() }, {}, {})

        val slow = history.reload()
        history.reload().join()
        first.complete(old)
        slow.join()

        assertEquals(emptyList<Long>(), ids(history))
    }

    @Test
    fun `one that cannot be read says so, logs no text, and can still be deleted`() = withRealCore(documents) { core ->
        documents.stored["history"] = JsonPrimitive("Olá")
        val history = history(core)

        history.reload().join()
        assertEquals(HistoryItems.Unreadable, history.state.value.items)
        assertEquals(1, logged.size)
        assertFalse("$logged", "Olá" in logged.single())

        history.askToClear()
        history.answer(true).join()
        assertEquals(HistoryState(HistoryItems.Read(emptyList())), history.state.value)
    }

    @Test
    fun `to turn it off warns first, and deletes only after a yes`() = withRealCore(documents) { core ->
        dictated(1 to NOW)
        val history = history(core)
        history.reload().join()

        history.turn(false).join()
        assertEquals(Question.TURN_OFF, history.state.value.question)
        history.answer(false).join()
        assertEquals(null, history.state.value.question)
        assertEquals(listOf(1L), ids(history))
        assertTrue(isOn(core))

        history.turn(false).join()
        history.answer(true).join()
        assertEquals(HistoryState(HistoryItems.Read(emptyList())), history.state.value)
        assertFalse(isOn(core))

        history.turn(true).join()
        assertEquals(null, history.state.value.question)
        assertTrue(isOn(core))
    }

    @Test
    fun `in the first use, an empty one is turned off at once, and on again`() = withRealCore(documents) { core ->
        val history = history(core)

        history.turnInFirstUse(false).join()
        assertEquals(HistoryState(HistoryItems.Read(emptyList())), history.state.value)
        assertFalse(isOn(core))

        history.turnInFirstUse(true).join()
        assertTrue(isOn(core))
    }

    @Test
    fun `in the first use seen again, one that has Ditados asks first, also if they came after the last read`() =
        withRealCore(documents) { core ->
            val history = history(core)
            history.reload().join()
            dictated(1 to NOW)

            history.turnInFirstUse(false).join()

            assertEquals(Question.TURN_OFF, history.state.value.question)
            assertEquals(listOf(1L), ids(history))
            assertTrue(isOn(core))
        }

    @Test
    fun `in the first use, one that cannot be read asks first`() = withRealCore(documents) { core ->
        documents.stored["history"] = JsonPrimitive("Olá")
        val history = history(core)

        history.turnInFirstUse(false).join()

        assertEquals(Question.TURN_OFF, history.state.value.question)
        assertTrue(isOn(core))
    }

    @Test
    fun `to delete all asks first, and an answer without a question does nothing`() = withRealCore(documents) { core ->
        dictated(1 to NOW, 2 to NOW)
        val history = history(core)
        history.reload().join()

        history.answer(true).join()
        assertEquals(listOf(2L, 1L), ids(history))
        history.askToClear()
        assertEquals(Question.CLEAR, history.state.value.question)
        assertEquals(listOf(2L, 1L), ids(history))
        history.answer(true).join()

        assertEquals(HistoryState(HistoryItems.Read(emptyList())), history.state.value)
        assertTrue(isOn(core))
    }

    @Test
    fun `an item is deleted without a question, and only that one`() = withRealCore(documents) { core ->
        dictated(1 to NOW, 2 to NOW, 3 to NOW)
        val history = history(core)
        history.reload().join()

        history.delete(2).join()

        assertEquals(listOf(3L, 1L), ids(history))
        assertEquals(null, history.state.value.question)
    }

    @Test
    fun `what could not be done says so, with what is still there, until the next action`() = withRealCore(documents) { core ->
        dictated(1 to NOW)
        val history = history(core)
        history.reload().join()
        val before = history.state.value
        documents.isFull = true

        history.delete(1).join()
        assertEquals(before.copy(note = ItemNote(1, ItemNote.Kind.NOT_DELETED)), history.state.value)
        history.askToClear()
        history.answer(true).join()
        assertEquals(before.copy(failure = Failure.CLEAR), history.state.value)
        history.turn(false).join()
        history.answer(true).join()
        assertEquals(before.copy(failure = Failure.TURN_OFF), history.state.value)
        history.turn(true).join()
        assertEquals(before.copy(failure = Failure.TURN_ON), history.state.value)
        assertFalse("$logged", logged.any { "Olá" in it })

        documents.isFull = false
        history.delete(1).join()
        assertEquals(HistoryState(HistoryItems.Read(emptyList())), history.state.value)
    }

    @Test
    fun `a text is copied, and the item says whether it was`() = withRealCore(documents) { core ->
        val history = history(core)

        history.copy(1, "raw 1")
        assertEquals(listOf("raw 1"), copied)
        assertEquals(ItemNote(1, ItemNote.Kind.COPIED), history.state.value.note)

        val refused = History(this, logged::add, core::call, {}) { error("too large: $it") }
        refused.copy(2, "Olá")
        assertEquals(ItemNote(2, ItemNote.Kind.NOT_COPIED), refused.state.value.note)
        assertFalse("$logged", logged.any { "Olá" in it })
    }

    @Test
    fun `the log has no text that comes in an error, of a read or of a change`() = withRealCore(documents) {
        val history = History(this, logged::add, { _, _ -> error("unexpected: Olá") }, {}, {})

        history.delete(1).join()

        assertEquals(2, logged.size)
        assertFalse("$logged", logged.any { "Olá" in it })
    }

    @Test
    fun `a state in a log would not have what was said`() {
        val item = HistoryItem(1, NOW, "Olá.", "olá", "pt", cleaned = true)

        assertFalse("${HistoryState(HistoryItems.Read(listOf(item)))}".contains("olá", ignoreCase = true))
    }

    /** As the core stores them. */
    private fun dictated(vararg items: Pair<Int, Long>) {
        val list = items.joinToString { (id, at) ->
            """{"id": $id, "at": $at, "text": "Final $id.", "rawText": "raw $id", "language": "pt", "cleaned": true}"""
        }
        documents.stored["history"] = Json.parseToJsonElement("""{"version": 1, "data": {"items": [$list]}}""")
    }

    private suspend fun isOn(core: Core) = settingsIn(core.call("settings")).history

    private fun items(history: History) = (history.state.value.items as? HistoryItems.Read)?.items

    private fun ids(history: History) = items(history)?.map { it.id }

    private fun CoroutineScope.history(core: Core) = History(
        this,
        logged::add,
        core::call,
        { core.call("changeSettings", buildJsonObject { put("history", it) }) },
        copied::add,
    )

    private companion object {
        const val DAY = 86_400_000L
    }
}
