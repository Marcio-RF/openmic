package io.github.marciorf.openmic.diagnostics

import kotlinx.serialization.Serializable

/** What the diagnostics screen shows about the service and its core. */
data class Diagnostics(
    /** Milliseconds since the Unix epoch. */
    val serviceStartedAt: Long,
    /** From the start of the service until the core could take a call. */
    val loadedAfterMs: Long? = null,
    /** From the start of the service until the core answered its first call. */
    val firstAnswerAfterMs: Long? = null,
    val lastCheck: Check = Check.Running,
) {
    sealed interface Check {
        data object Running : Check

        data class Done(val result: PortCheck, val finishedAt: Long, val tookMs: Long) : Check

        data class Failed(val message: String) : Check
    }
}

/** `PortCheck` in `packages/core/src/port-check.ts`. */
@Serializable
data class PortCheck(val http: Http, val document: Document, val now: Long) {
    /** [status] comes only with the type "response". */
    @Serializable
    data class Http(val type: String, val status: Int? = null)

    @Serializable
    data class Document(val runs: Int, val lastRunAt: Long)
}
