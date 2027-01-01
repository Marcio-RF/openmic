package io.github.marciorf.openmic.core

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.QuickJsException
import com.dokar.quickjs.binding.asyncFunction
import com.dokar.quickjs.binding.function
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/** Calls an operation of the core, and throws if it rejects. See [Core.call]. */
typealias CallCore = suspend (operation: String, input: JsonElement) -> JsonElement

/** An error that the core threw, with the name of its JavaScript class. */
class CoreException(val name: String, message: String) : Exception("$name: $message")

/**
 * The core of `packages/core`, running in one QuickJS instance. Everything
 * that crosses between Kotlin and JavaScript is JSON text.
 *
 * quickjs-kt runs one evaluation at a time, and an evaluation only ends after
 * every request it made. So there is a single evaluation that never ends, and
 * it takes the calls: a call waiting for the network does not hold the others.
 */
class Core private constructor(private val quickJs: QuickJs) : AutoCloseable {
    private val job = SupervisorJob()
    private val calls = Channel<Call>(Channel.UNLIMITED)
    private val answers = ConcurrentHashMap<Long, Waiting>()
    private val lastId = AtomicLong()

    /** The first rejection that nothing handled, for [finish]. */
    @Volatile
    private var unhandled: CoreException? = null
    private val serving = CoroutineScope(job + Dispatchers.Default).launch(start = CoroutineStart.LAZY) { serve() }

    /**
     * Calls an operation of `Core` in `packages/core/src/index.ts`, `checkPorts`,
     * `languages`, or `importDictionaryText`, which is `importDictionary` with the
     * text of a file: see [HOST].
     *
     * The core asks [isCancelled] while it works, from any thread. Then it is
     * the core that ends the call, with an answer or an error. To cancel the
     * coroutine that waits here also tells the core, but loses the answer.
     */
    suspend fun call(
        operation: String,
        input: JsonElement = JsonNull,
        isCancelled: () -> Boolean = { false },
    ): JsonElement {
        val id = lastId.incrementAndGet()
        val answer = CompletableDeferred<JsonElement>(job)
        answers[id] = Waiting(answer, isCancelled)
        try {
            calls.trySend(Call(id, operation, input)).getOrThrow()
            return answer.await()
        } finally {
            answers.remove(id)
            answer.cancel()
        }
    }

    /**
     * Takes no more calls, and returns when the core has nothing left to do, also
     * in the background. Throws if a rejection was not handled since the start.
     * The app never stops like this: it is for the tests.
     */
    internal suspend fun finish() {
        calls.close()
        serving.join()
        unhandled?.let { throw it }
    }

    /** The calls in progress are cancelled. */
    override fun close() {
        job.cancel()
        quickJs.close()
    }

    private suspend fun evaluate(bundle: String, ports: Ports) {
        quickJs.asyncFunction("openMicNextCall") { Json.encodeToString(nextCall()) }
        quickJs.function("openMicAnswer") { (id, outcome) -> answer((id as Number).toLong(), outcome as String) }
        quickJs.function("openMicIsCancelled") { (id) -> calledOff((id as Number).toLong()) }
        quickJs.asyncFunction("openMicSendHttp") { (request) ->
            Json.encodeToString(ports.http.send(Json.decodeFromString(request as String)))
        }
        quickJs.asyncFunction("openMicRead") { (name) -> ports.storage.read(name as String).toString() }
        quickJs.asyncFunction("openMicWrite") { (name, document) ->
            ports.storage.write(name as String, Json.parseToJsonElement(document as String))
        }
        quickJs.function("openMicNow") { ports.clock.now() }
        quickJs.asyncFunction("openMicLanguage") { ports.system.language() }
        quickJs.evaluate<Any?>(bundle, "core.quickjs.js")
        quickJs.evaluate<Any?>(HOST, "host.js")
    }

    private fun answer(id: Long, outcome: String) {
        val (value, error) = Json.decodeFromString<Outcome>(outcome)
        val answer = answers[id]?.answer ?: return
        if (error == null) {
            answer.complete(value)
        } else {
            answer.completeExceptionally(CoreException(error.name, error.message))
        }
    }

    /** Nobody waits for a call that is no longer in [answers]. */
    private fun calledOff(id: Long): Boolean = answers[id]?.isCancelled?.invoke() ?: true

    private suspend fun serve() {
        while (true) {
            try {
                quickJs.evaluate<Any?>("openMicServe()", "serve.js")
                return
            } catch (error: Exception) {
                currentCoroutineContext().ensureActive()
                // A rejection that nothing handled ends the evaluation, and
                // with it the calls in progress. The core keeps its state.
                val stopped = CoreException("CoreStopped", error.message.orEmpty())
                unhandled = unhandled ?: stopped
                answers.values.forEach { it.answer.completeExceptionally(stopped) }
            }
        }
    }

    /** Skips the calls that ended while they were in the queue. Null when there will be no more. */
    private suspend fun nextCall(): Call? {
        for (call in calls) {
            if (answers.containsKey(call.id)) return call
        }
        return null
    }

    private class Waiting(val answer: CompletableDeferred<JsonElement>, val isCancelled: () -> Boolean)

    @Serializable
    private data class Call(val id: Long, val operation: String, val input: JsonElement)

    @Serializable
    private data class Outcome(val value: JsonElement = JsonNull, val error: Error? = null) {
        @Serializable
        data class Error(val name: String, val message: String)
    }

    companion object {
        /** Returns when the core is ready for calls. */
        suspend fun load(bundle: String, ports: Ports): Core {
            val core = Core(QuickJs.create(Dispatchers.Default))
            try {
                core.evaluate(bundle, ports)
            } catch (error: Throwable) {
                core.close()
                throw error
            }
            core.serving.start()
            return core
        }
    }
}

/** The JavaScript side of the boundary. The `openMic*` functions are the ones above. */
private const val HOST = """
{
  const ports = {
    http: {
      send: async (request) =>
        JSON.parse(await openMicSendHttp(JSON.stringify(request))),
    },
    storage: {
      read: async (name) => JSON.parse(await openMicRead(name)),
      write: async (name, document) => {
        await openMicWrite(name, JSON.stringify(document));
      },
    },
    clock: { now: () => openMicNow() },
    system: { language: () => openMicLanguage() },
  };
  const core = OpenMicCore.createCore(ports);
  const operations = {
    ...core,
    checkPorts: () => OpenMicCore.checkPorts(ports),
    languages: () => ({
      all: OpenMicCore.WHISPER_LANGUAGES,
      verified: OpenMicCore.VERIFIED_LANGUAGES,
    }),
    // The parser of Kotlin takes some texts that are not JSON, which would then
    // break the call. What is not JSON is not a file of a Dicionário either.
    importDictionaryText: (text) => {
      let file;
      try {
        file = JSON.parse(text);
      } catch {
        return { type: "invalid" };
      }
      return core.importDictionary(file);
    },
  };
  // JavaScript can throw any value, and not only an `Error`.
  const describe = (error) => {
    try {
      return {
        name: String(error?.name ?? "Error"),
        message: String(error?.message ?? error),
      };
    } catch {
      return { name: "Error", message: "unknown" };
    }
  };
  const run = async ({ id, operation, input }) => {
    let outcome;
    try {
      const cancellation = {
        get cancelled() {
          return openMicIsCancelled(id);
        },
      };
      outcome = {
        value: (await operations[operation](input, cancellation)) ?? null,
      };
    } catch (error) {
      outcome = { error: describe(error) };
    }
    openMicAnswer(id, JSON.stringify(outcome));
  };
  globalThis.openMicServe = async () => {
    let call;
    while ((call = JSON.parse(await openMicNextCall()))) run(call);
  };
}
"""
