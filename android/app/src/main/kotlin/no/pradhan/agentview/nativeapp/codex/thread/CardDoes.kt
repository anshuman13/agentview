package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.ReplyPlace
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.meetings.joinLink
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.putOff
import no.pradhan.agentview.nativeapp.codex.replyPlace
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.RowAsk
import no.pradhan.agentview.nativeapp.sessions.rowAsk

// Where a card, or a line under it, leads.
interface CardOpens {
    fun open(to: Opens)
    fun chat(id: String)
    fun goThrough()
    fun status()
}

// What the buttons of a card do. Only Send posts a reply, and only AskFirst a question.
class CardDoes(
    val log: CardLog,
    val opens: CardOpens,
    private val tasks: TaskActions,
    private val replies: ReplyOps,
    private val answer: (RowAsk, Boolean) -> Unit,
    private val now: () -> Long = System::currentTimeMillis
) {
    // reply is the draft of an ask's card, picked the actions chosen on a meeting's.
    internal fun press(press: Press, card: Card, reply: ReplyEdit? = null, picked: Set<String>? = null) = when (card) {
        is Card.Meeting -> join(card.row)
        is Card.After -> onAfter(press, card, picked)
        is Card.Unsure -> if (press == Press.Done) tasks.done(card.row) else tasks.notDone(card.row)
        is Card.Waits -> when (val n = card.need) {
            is Need.Chat -> onChat(press, n)
            is Need.Ask -> onAsk(press, card, n.row, reply)
            is Need.Confirm -> onTask(press, card, n.row)
        }
    }

    fun openCard(card: Card) = when (card) {
        is Card.Meeting -> opens.open(Opens.Meeting(card.row))
        is Card.After -> opens.open(Opens.Meeting(card.row))
        is Card.Unsure -> opens.open(Opens.Task(card.row))
        is Card.Waits -> when (val n = card.need) {
            is Need.Chat -> opens.chat(n.chat.id)
            is Need.Ask -> opens.open(Opens.Task(n.row))
            is Need.Confirm -> opens.open(Opens.Task(n.row))
        }
    }

    private fun join(m: Row) {
        val link = joinLink(m) ?: return
        opens.open(Opens.Link(link))
        log.join(m.key, now())
    }

    private fun onAfter(press: Press, card: Card.After, picked: Set<String>?) {
        when (press) {
            Press.NotMine -> card.toAdd.forEach { tasks.dismiss(it, NOT_MINE) }
            Press.Add, Press.AddBoth, Press.AddAll -> {
                val chosen = card.toAdd.filter { picked == null || it.key in picked }
                val added = chosen.filter { tasks.edit(it, mapOf("status" to "open")) }
                if (added.isEmpty()) return
                log.added = Added(card.row.key, added.map { it.key }, now())
            }
            else -> Unit
        }
        log.say(card.row.key, now())
    }

    fun undoAdded(added: Added, open: List<Row>) {
        if (open.count { tasks.edit(it, mapOf("status" to "suggested")) } == 0) return
        log.added = null
        log.unsay(added.meeting)
    }

    private fun onChat(press: Press, n: Need.Chat) {
        val ask = n.chat.rowAsk(readOnly = false)
        if (ask != null && (press == Press.Allow || press == Press.Deny)) {
            answer(ask, press == Press.Allow)
        } else {
            opens.chat(n.chat.id)
        }
    }

    private fun onAsk(press: Press, card: Card, row: Row, reply: ReplyEdit?) {
        when (press) {
            Press.Send -> reply?.send(replies, row)
            Press.AskFirst -> reply?.ask(replies, row)
            Press.Undo -> reply?.undo()
            Press.Edit -> reply?.edit(reply.text(row))
            Press.Cancel -> reply?.cancel(row.draft)
            Press.Write -> write(row, reply)
            else -> onTask(press, card, row)
        }
    }

    // The hub posts to a Slack thread; a mail is answered in its own app.
    private fun write(row: Row, reply: ReplyEdit?) {
        if (replyPlace(row) == ReplyPlace.Here) {
            reply?.edit("")
        } else {
            safeHref(row.sourceUrl)?.let { opens.open(Opens.Link(it)) }
        }
    }

    private fun onTask(press: Press, card: Card, row: Row) {
        when (press) {
            Press.Later -> {
                log.forget(card.key)
                tasks.putOff(row, now())
            }
            Press.NotMine -> tasks.dismiss(row, NOT_MINE)
            Press.Add -> tasks.accept(row)
            else -> opens.open(Opens.Task(row))
        }
    }
}

private const val MAX_KEPT = 50

// When nothing needs you, that line has a time too.
const val QUIET = "quiet"

// When each card first came up, and the meetings you joined, kept over a restart of the app.
class CardLog(private val kv: KeyValue) {
    private val serializer = MapSerializer(String.serializer(), Long.serializer())
    private var cameUp = kv.decodeOrKeep("thread.cards", serializer, emptyMap())
    private var joins by mutableStateOf(kv.decodeOrKeep("thread.joined", serializer, emptyMap()))
    val joined get() = joins.keys

    // The meetings that are over and that you are done with, and the actions added last.
    private var over by mutableStateOf(kv.decodeOrKeep("thread.said", serializer, emptyMap()))
    val said get() = over.keys
    private var lastAdded by mutableStateOf(kv.decodeOrKeep("thread.added", Added.serializer().nullable, null))
    var added: Added?
        get() = lastAdded
        set(value) {
            lastAdded = value
            kv.put("thread.added", protocolJson.encodeToString(Added.serializer().nullable, value))
        }

    fun firstSeen(key: String, now: Long): Long {
        cameUp[key]?.let { return it }
        // The quiet line starts anew after a card.
        val kept = (cameUp - QUIET + (key to now)).entries.toList().takeLast(MAX_KEPT)
        save(kept.associate { it.key to it.value })
        return now
    }

    // A card that was put off has a new time when it comes back.
    fun forget(key: String) = save(cameUp - key)

    fun join(meeting: String, now: Long) {
        joins = joins.filterValues { now - it < DAY_MS } + (meeting to now)
        kv.put("thread.joined", protocolJson.encodeToString(serializer, joins))
    }

    fun say(meeting: String, now: Long) {
        val kept = (over - meeting + (meeting to now)).entries.toList().takeLast(MAX_KEPT)
        saveOver(kept.associate { it.key to it.value })
    }

    fun unsay(meeting: String) = saveOver(over - meeting)

    private fun saveOver(next: Map<String, Long>) {
        over = next
        kv.put("thread.said", protocolJson.encodeToString(serializer, next))
    }

    private fun save(next: Map<String, Long>) {
        cameUp = next
        kv.put("thread.cards", protocolJson.encodeToString(serializer, next))
    }
}
