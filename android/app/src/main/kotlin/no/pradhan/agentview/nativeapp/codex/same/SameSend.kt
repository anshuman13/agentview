package no.pradhan.agentview.nativeapp.codex.same

import androidx.compose.runtime.mutableStateMapOf
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.ui.plural

// Sends one reply to everybody who is ticked, each in their own thread. Undo stops all of them for the usual seconds.
class SameSend(private val wait: SendWait, private val replies: ReplyOps, private val store: CodexStore) {
    // out: those you left out, who become requests of their own.
    fun send(rows: List<Row>, reply: String, out: List<Row> = emptyList()) {
        if (rows.isEmpty() || !replies.allowed()) return
        out.forEach { store.update(it, mapOf("same_ask" to ALONE)) }
        replies.forgetWrong()
        // Everybody who has not got the reply yet, and those whose post came back without it.
        val open = rows.toMutableList()
        val missed = mutableListOf<Row>()
        wait.startAll(rows) { row, done ->
            replies.send(row, reply, edited = true, quiet = true) { sent, why ->
                // The one that did not go out keeps this reply.
                if (sent == null) store.update(row, mapOf("draft" to reply))
                done(sent, why)
                open -= row
                if (sent?.status != "sent") missed += row
                // One that waited too long stays open and did not go out either.
                val busy = open.any { wait.of(it.key) is Sending.Waits || wait.of(it.key) == Sending.Posts }
                val without = rows.filter { it in missed || it in open }
                if (!busy && without.isNotEmpty()) replies.missed(without)
            }
        }
    }

    fun undo(desk: SameDesk, group: SentTogether) =
        desk.undo(group) { row, same -> store.update(row, mapOf("same_ask" to same)) }
}

// The group as it was when Send was pressed: its requests close one by one while its page still shows them.
// out: those that were left out.
class SentTogether(val group: SameRows, val rows: List<Row>, val out: List<Row>)

// The replies to several people at once, by the key of their group. They stay when the page is left, so Undo is there
// for as long as they wait.
class SameDesk(private val wait: SendWait) {
    private val sent = mutableStateMapOf<String, SentTogether>()

    fun of(key: String): SentTogether? = sent[key]

    fun add(group: SentTogether) {
        sent[group.group.key] = group
    }

    fun waiting() = sent.values.filter { s -> s.rows.any { wait.of(it.key) is Sending.Waits } }

    // The same people may ask again after all of them got a reply.
    fun forgetDone(key: String) {
        val busy = sent[key]?.rows?.any { wait.of(it.key).let { step -> step != null && step !is Sending.Sent } }
        if (busy == false) sent.remove(key)
    }

    // back gives one that was left out its place in the group again. Those that are on their way go out.
    fun undo(group: SentTogether, back: (Row, String?) -> Unit) {
        if (group.rows.none { wait.of(it.key) is Sending.Waits }) return
        group.rows.forEach { wait.undo(it.key) }
        group.out.forEach { back(it, it.sameAsk) }
        sent.remove(group.group.key)
    }
}

// "The reply goes to Ada and Alan in 4 seconds"
fun goesLine(sent: SentTogether, wait: SendWait): String {
    val left = sent.rows.mapNotNull { (wait.of(it.key) as? Sending.Waits)?.left }.minOrNull() ?: 0
    return "The reply goes to ${namesLine(sent.rows.map(::shortPerson).distinct())} in ${plural(left, "second")}"
}

// What the page says of one person after Send.
fun sameState(step: Sending?): String = when (step) {
    is Sending.Waits -> "In ${step.left} ${if (step.left == 1) "second" else "seconds"}"
    Sending.Posts -> "Sending"
    is Sending.Sent -> "Sent"
    is Sending.Failed -> "Not sent"
    null -> "Has an answer"
}

// The same words as on the desktop.
fun missedLine(people: List<String>) = "${namesLine(people.distinct())} did not get the reply"

// Who still waits after the others got it: "Alan’s reply stays here until it is sent."
fun staysLine(failed: List<String>): String? = when (failed.size) {
    0 -> null
    1 -> "${failed.single()}’s reply stays here until it is sent."
    else -> "The replies to ${namesLine(failed)} stay here until they are sent."
}
