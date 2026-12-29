package io.github.marciorf.openmic.core

import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.job
import kotlinx.coroutines.launch

/** Opens something that lives as long as this scope: cancelling the scope closes it, even while it opens. */
fun <T : AutoCloseable> CoroutineScope.keepOpen(context: CoroutineContext, open: suspend () -> T): Deferred<T> {
    val opened = CompletableDeferred<T>(coroutineContext.job)
    launch(context) {
        try {
            // This coroutine owns it: the result of an `async` that is cancelled while it opens would be lost, still open.
            open().use {
                opened.complete(it)
                awaitCancellation()
            }
        } catch (error: Throwable) {
            opened.completeExceptionally(error)
        }
    }
    return opened
}
