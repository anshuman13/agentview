package no.pradhan.agentview.nativeapp.codex.same

import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.Sending

// Sends one reply to everybody who is ticked, each in their own thread. Undo stops all of them for the usual seconds.
class SameSend(private val wait: SendWait, private val replies: ReplyOps, private val store: CodexStore) {
    // out: those you left out, who become requests of their own.
    fun send(rows: List<Row>, reply: String, out: List<Row> = emptyList()) {
        if (rows.isEmpty() || !replies.allowed()) return
        out.forEach { store.update(it, mapOf("same_ask" to ALONE)) }
        wait.startAll(rows) { row, done ->
            replies.send(row, reply, edited = true, quiet = true) { sent, why ->
                // The one that did not go out keeps this reply.
                if (sent == null) store.update(row, mapOf("draft" to reply))
                done(sent, why)
            }
        }
    }

    fun undo(rows: List<Row>, out: List<Row> = emptyList()) {
        rows.forEach { wait.undo(it.key) }
        out.forEach { store.update(it, mapOf("same_ask" to it.sameAsk)) }
    }
}

// What the page says of one person after Send.
fun sameState(step: Sending?): String = when (step) {
    is Sending.Waits -> "In ${step.left} ${if (step.left == 1) "second" else "seconds"}"
    Sending.Posts -> "Sending"
    is Sending.Sent -> "Sent"
    is Sending.Failed -> "Not sent"
    null -> "Has an answer"
}

// Who still waits after the others got it: "Alan’s reply stays here until it is sent."
fun staysLine(failed: List<String>): String? = when (failed.size) {
    0 -> null
    1 -> "${failed.single()}’s reply stays here until it is sent."
    else -> "The replies to ${namesLine(failed)} stay here until they are sent."
}
