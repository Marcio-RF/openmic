package io.github.marciorf.openmic.observation

import io.github.marciorf.openmic.field.FieldText
import io.github.marciorf.openmic.field.FocusedField
import io.github.marciorf.openmic.observation.End.FIELD_EMPTIED
import io.github.marciorf.openmic.observation.End.NOT_READABLE
import io.github.marciorf.openmic.observation.End.NO_LEARNING
import io.github.marciorf.openmic.observation.End.OWN_APP
import io.github.marciorf.openmic.observation.End.SECRET_FIELD
import io.github.marciorf.openmic.observation.End.SERVICE_OFF
import io.github.marciorf.openmic.observation.End.TIME_OVER
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

// `LIMIT`, `LOOK_INTERVAL` and `SETTLED_AFTER` are those of `observation.rs`, of the Windows
// app. What causes a look and how much is compared are different: see `Observation` and
// `CHARS_AROUND`.

/** How long the user has to correct the text. */
private val LIMIT = 30.seconds

/** From one look to the next. Each one is work for the app that has the field. */
private val LOOK_INTERVAL = 400.milliseconds

/** For an app that does not tell each change. */
private val LOOK_WITHOUT_EVENT = 2.seconds

/** A text that stays the same for this long has no word that is half typed, as far as can be known. */
private val SETTLED_AFTER = 800.milliseconds

/**
 * What is compared on each side of the inserted text: some 50 words, of which the
 * core uses 20, and what the user may write there. Windows gives up to 20,000
 * characters, but there the core runs more than ten times as fast. Here it takes
 * seconds for a field like that, and holds the next Ditado meanwhile.
 */
private const val CHARS_AROUND = 300

/** What ended an observation. The log has it, to tell why nothing was learned. */
enum class End {
    /** Also when the app made the same field again. */
    FOCUS_LEFT,
    FIELD_EMPTIED,
    ANOTHER_DITADO,
    TIME_OVER,
    NOT_READABLE,
    SECRET_FIELD,

    /** The field asked for it, as those of a browser in incognito mode do. */
    NO_LEARNING,

    /** A field of OpenMic itself, such as the form of a Termo, where a correction is no lesson. */
    OWN_APP,
    SERVICE_OFF,
}

/** What an observation has for the core, also for the log. */
enum class Outcome {
    CORRECTED,
    UNCHANGED,

    /** It changed, and never stayed still for long enough. */
    NOT_SETTLED,
    HALF_TYPED,

    /** Because of how it ended, whatever it had. */
    DROPPED,
}

/** The inserted text and what is around it, in whole words. */
class Corrected(
    /** Right after the insertion, with the inserted text. */
    val before: String,
    val now: String,
)

class Observed(val outcome: Outcome, val corrected: Corrected? = null)

/** What a look at the field gives. */
sealed interface Look {
    class Text(val field: FieldText) : Look

    /** There is no text, and nothing more to look at. */
    data class Over(val end: End) : Look
}

/** The field where a Ditado put its text. */
fun interface ObservedField {
    suspend fun look(): Look
}

/**
 * [ownApp] is the package of OpenMic. [read] is only called for a field that may be
 * read. It can change at any moment, so this is for each look.
 */
fun lookAt(field: FocusedField, ownApp: String, read: () -> FieldText?): Look = when {
    field.app == ownApp -> Look.Over(OWN_APP)
    field.secret -> Look.Over(SECRET_FIELD)
    field.noLearning -> Look.Over(NO_LEARNING)
    // A page that does not show the field inside it: what it has is not the text of the field.
    !field.editable -> Look.Over(NOT_READABLE)
    else -> read()?.let(Look::Text) ?: Look.Over(NOT_READABLE)
}

/**
 * Follows the [field] where a Ditado just put its text, to see how the user
 * corrects it. It only says which text goes to the core, and when: the core
 * says what is learned.
 *
 * Windows looks all the time. Here the changes that Android tells cause a look,
 * which comes at once in a field that was still, and without them it looks
 * only now and then.
 */
class Observation(
    private val insertedText: String,
    private val field: ObservedField,
    private val clock: TimeSource,
    /** What the field showed before the Ditado, which may have been its hint. Null when it is not known. */
    private val textBeforeDitado: String? = null,
) {
    private val changes = Channel<Unit>(Channel.CONFLATED)
    private var texts: Texts? = null

    /** The last one that the field gave. */
    private var previous: FieldText? = null

    /** The hint of the field, when the app gives it as a text like any other. */
    private var hint: String? = null

    /** The text of the field, or where the user is, may have changed. */
    fun onChange() {
        changes.trySend(Unit)
    }

    /** Returns when it ends by itself. It can be cancelled at any moment. */
    suspend fun run(): End {
        val limit = clock.markNow() + LIMIT
        while (true) {
            when (val look = field.look()) {
                is Look.Over -> return look.end
                is Look.Text -> {
                    // A chat empties the field when the message goes. What comes next is another one.
                    if (look.field.text.none(Char::isLetterOrDigit) || showsHint(look.field)) return FIELD_EMPTIED
                    previous = look.field
                    val texts = texts ?: Texts(Part.around(insertedText, look.field), look.field.text, clock.markNow()).also { texts = it }
                    // So near the cut, each change takes letters out of the inserted text or puts them back, as a correction would.
                    if (look.field.mayBeCut && texts.reachEnd) return NOT_READABLE
                    texts.see(look.field.text, clock.markNow())
                }
            }
            delay(LOOK_INTERVAL)
            // To find out whether the text stayed as it is.
            val next = if (texts?.isSettled == false) SETTLED_AFTER - LOOK_INTERVAL else LOOK_WITHOUT_EVENT
            withTimeoutOrNull(minOf(next, -limit.elapsedNow())) { changes.receive() }
            if (limit.hasPassedNow()) return TIME_OVER
        }
    }

    /**
     * Whether the field is empty, and [now] is only its hint. An app can give it as
     * a text, without saying so: WhatsApp seems to. Two things tell it:
     * - It was there before the Ditado, which took it away. A text would have stayed.
     * - The cursor went back to the start, and no word is left of what was there.
     */
    private fun showsHint(now: FieldText): Boolean {
        val previous = previous
        if (previous == null) {
            hint = textBeforeDitado?.takeIf { it !in now.text }
            return false
        }
        return now.text == hint ||
            now.selectionEnd == 0 && previous.selectionEnd != 0 && now.text.words().none(previous.text.words()::contains)
    }

    /** What there is for the core after this [end], which can come from outside. */
    fun endedBy(end: End): Observed = when (end) {
        NOT_READABLE, SECRET_FIELD, NO_LEARNING, OWN_APP, SERVICE_OFF -> Observed(Outcome.DROPPED)
        else -> texts?.observed() ?: Observed(Outcome.UNCHANGED)
    }
}

private fun String.words() = split(NOT_IN_A_WORD).filter(String::isNotEmpty).toSet()

private val NOT_IN_A_WORD = Regex("[^\\p{L}\\p{N}]+")

/** What was seen in the field. */
private class Texts(private val part: Part, text: String, now: TimeMark) {
    private val first = part.of(text)

    /** The last one that stayed for [SETTLED_AFTER], or the [first]. */
    private var settled = first
    private var last = first
    private var lastSince = now

    val isSettled get() = settled == last
    val reachEnd get() = part.reachesEnd

    fun see(text: String, now: TimeMark) {
        val seen = part.of(text)
        if (seen != last) {
            last = seen
            lastSince = now
        } else if (lastSince.elapsedNow() >= SETTLED_AFTER) {
            settled = seen
        }
    }

    /**
     * The last text may have a word that is half typed, and so may the settled
     * one, if the user stopped to think. What came next tells.
     */
    fun observed(): Observed = when {
        settled == first -> Observed(if (last == first) Outcome.UNCHANGED else Outcome.NOT_SETTLED)
        goesOnWithAWord(settled, last) -> Observed(Outcome.HALF_TYPED)
        else -> Observed(Outcome.CORRECTED, Corrected(first, settled))
    }
}

/**
 * The part of a field between [before] characters at its start and [after] at its
 * end, which stay the same while the user corrects what is between them, wherever
 * the cursor goes. In a text that Android cuts, the end moves with each change, and
 * only what is far from it can be followed.
 */
private class Part(private val before: Int, private val after: Int) {
    val reachesEnd get() = after == 0

    fun of(text: String): String {
        val from = before.coerceAtMost(text.length)
        val cut = text.substring(from, (text.length - after).coerceAtLeast(from))
        // The cut may be inside a word, which the core could take for a correction.
        val start = if (before == 0) 0 else cut.indexOfFirst(Char::isWhitespace) + 1
        val end = if (after == 0) cut.length else cut.indexOfLast(Char::isWhitespace)
        return if (start < end) cut.substring(start, end) else ""
    }

    companion object {
        /** Right after the insertion, the cursor is nearly always at the end of the [insertedText]. */
        fun around(insertedText: String, field: FieldText): Part {
            val (text, _, selectionEnd) = field
            // The inserted text is where the field gives nothing. An equal one before it is another.
            if (selectionEnd > text.length) return Part(before = text.length, after = 0)
            val cursor = selectionEnd.takeIf { it in 0..text.length } ?: text.length
            // The same text can be there more than once, and the cursor can be elsewhere.
            val found = text.lastIndexOf(insertedText, cursor - insertedText.length).takeIf { it >= 0 } ?: text.lastIndexOf(insertedText)
            // The app can have changed its spaces.
            val end = if (found < 0) cursor else found + insertedText.length
            return Part(
                before = (end - insertedText.length - CHARS_AROUND).coerceAtLeast(0),
                after = (text.length - end - CHARS_AROUND).coerceAtLeast(0),
            )
        }
    }
}

/** Whether the change from one text to the other begins or ends inside of a word. */
private fun goesOnWithAWord(before: String, after: String): Boolean {
    if (before == after) return false
    val start = before.commonPrefixWith(after).length
    val end = before.commonSuffixWith(after).length.coerceAtMost(minOf(before.length, after.length) - start)
    fun String.isCutAt(at: Int) = at in 1..<length && this[at - 1].isLetterOrDigit() && this[at].isLetterOrDigit()
    return listOf(before, after).any { it.isCutAt(start) || it.isCutAt(it.length - end) }
}
