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
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.meetings.joinLink
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.WAITS_ROUTE
import no.pradhan.agentview.nativeapp.codex.overview.hourWord
import no.pradhan.agentview.nativeapp.codex.overview.isCalendar
import no.pradhan.agentview.nativeapp.codex.overview.needTitle
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.replyPlace
import no.pradhan.agentview.nativeapp.codex.same.SameDesk
import no.pradhan.agentview.nativeapp.codex.same.SentTogether
import no.pradhan.agentview.nativeapp.codex.tasks.OLD_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.OldAnswer
import no.pradhan.agentview.nativeapp.codex.tasks.OldAsk
import no.pradhan.agentview.nativeapp.codex.tasks.answerSaid
import no.pradhan.agentview.nativeapp.codex.tasks.notSaved
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.RowAsk
import no.pradhan.agentview.nativeapp.sessions.rowAsk

// Where a card, or a line under it, leads.
interface CardOpens {
    fun open(to: Opens)
    fun chat(id: String)
    fun page(route: String)
    fun retry()
}

// What the buttons of a card do. Only Send posts a reply, and only AskFirst a question. Later asks until when first
// (LaterSheet), and Fix runs what the setup row has.
class CardDoes(
    val log: CardLog,
    val opens: CardOpens,
    val tasks: TaskActions,
    private val replies: ReplyOps,
    private val answer: (RowAsk, Boolean) -> Unit,
    private val pick: (LiveChat, String) -> Unit,
    private val now: () -> Long = System::currentTimeMillis
) {
    // reply is the draft of an ask's card, picked the actions chosen on a meeting's.
    internal fun press(press: Press, card: Card, reply: ReplyEdit? = null, picked: Set<String>? = null) = when (card) {
        is Card.Offline, is Card.Full, is Card.Broken -> onTrouble(press)
        is Card.Meeting -> if (press == Press.OpenMeeting) openCard(card) else join(card.row)
        is Card.After -> onAfter(press, card, picked)
        is Card.Same, is Card.Chats -> openCard(card)
        is Card.Due -> if (press == Press.Keep) keep(card) else openCard(card)
        is Card.Unsure -> if (press == Press.Done) tasks.done(card.row) else tasks.notDone(card.row)
        is Card.Old -> onOld(press, card.ask)
        is Card.Waits -> onNeed(press, card.need, reply)
    }

    internal fun undoSame(desk: SameDesk, sent: SentTogether) =
        desk.undo(sent) { row, same -> tasks.edit(row, mapOf("same_ask" to same)) }

    private fun onOld(press: Press, ask: OldAsk) = when {
        ask !is OldAsk.One -> opens.page(OLD_ROUTE)
        press == Press.Drop -> answerOld(ask.row, OldAnswer.Drop)
        press == Press.DoToday -> answerOld(ask.row, OldAnswer.Today)
        else -> Unit
    }

    fun answerOld(row: Row, answer: OldAnswer) {
        val failed = tasks.answerOld(listOf(row), answer) { answerSaid(answer, taskTitle(row), now()) }
        if (failed.isNotEmpty()) tasks.say(notSaved(listOf(taskTitle(row))))
    }

    private fun keep(card: Card.Due) {
        val (from, to) = card.slot ?: return
        val said = "${clock(from)} to ${clock(to)} is kept for ${taskTitle(card.row)}"
        tasks.change(card.row, mapOf("at" to from, "rolls" to null, "rolled_from" to null), said)
    }

    private fun onTrouble(press: Press) = when (press) {
        Press.Retry -> opens.retry()
        Press.ShowWaits -> opens.page(WAITS_ROUTE)
        else -> Unit
    }

    private fun onNeed(press: Press, n: Need.Home, reply: ReplyEdit?) = when (n) {
        is Need.Chat -> onChat(press, n)
        is Need.Ask -> onAsk(press, n.row, reply)
        is Need.Confirm -> onTask(press, n.row)
    }

    // Takes the card away until then. An ask or a task is put off on every device, the rest only here.
    fun putOff(card: Card, until: Long) {
        log.forget(card.key)
        val day = if (daysFrom(until, now()) == 0L) "" else "tomorrow "
        val by = neededBy(card)?.second?.takeIf { it > until && daysFrom(it, now()) == 0L }
        val before = by?.let { ", before ${hourWord(it)}" }.orEmpty()
        val comes = if (card is Card.Chats) "come" else "comes"
        val said = "${awayName(card)} $comes back ${day}at ${clock(until)}$before"
        if (card is Card.Same) return putOffAll(card.rows.all, until, said)
        rowOf(card)?.let { return tasks.change(it, mapOf("snoozed_until" to until), said) }
        val keys = if (card is Card.Chats) card.chats.map { Need.Chat(it).key } else listOf(card.key)
        keys.forEach { log.putOff(it, until, now()) }
        tasks.undoable(said) { keys.forEach(log::back) }
    }

    private fun putOffAll(rows: List<Row>, until: Long, said: String) {
        val put = rows.filter { tasks.edit(it, mapOf("snoozed_until" to until)) }
        if (put.isEmpty()) return
        tasks.undoable(said) { put.forEach { tasks.edit(it, mapOf("snoozed_until" to it.snoozedUntil)) } }
    }

    fun openCard(card: Card) = when (card) {
        is Card.Offline, is Card.Full, is Card.Broken -> Unit
        is Card.Same -> opens.page(card.key)
        is Card.Meeting -> opens.open(Opens.Meeting(card.row))
        is Card.After -> opens.open(Opens.Meeting(card.row))
        is Card.Unsure -> opens.open(Opens.Task(card.row))
        is Card.Old -> openOld(card.ask)
        is Card.Due -> opens.open(Opens.Task(card.row))
        is Card.Chats -> opens.chat(card.chats.first().id)
        is Card.Waits -> openNeed(card.need)
    }

    private fun openOld(ask: OldAsk) = when (ask) {
        is OldAsk.One -> opens.open(Opens.Task(ask.row))
        is OldAsk.Many -> opens.page(OLD_ROUTE)
    }

    private fun openNeed(n: Need.Home) = when (n) {
        is Need.Chat -> opens.chat(n.chat.id)
        is Need.Ask -> opens.open(Opens.Task(n.row))
        is Need.Confirm -> opens.open(Opens.Task(n.row))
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
        val option = when (press) {
            Press.Pick -> 0
            Press.Other -> 1
            else -> null
        }?.let { n.chat.pickOf(readOnly = false)?.options?.getOrNull(it) }
        if (option != null) {
            pick(n.chat, option.label)
        } else if (ask != null && press in listOfNotNull(Press.Deny, Press.Allow.takeIf { ask.allow })) {
            answer(ask, press == Press.Allow)
        } else {
            opens.chat(n.chat.id)
        }
    }

    private fun onAsk(press: Press, row: Row, reply: ReplyEdit?) {
        when (press) {
            Press.Send -> reply?.send(replies, row)
            Press.AskFirst -> reply?.ask(replies, row)
            Press.Retry -> reply?.again(replies, row)
            Press.Undo -> reply?.undo()
            Press.Edit -> reply?.edit(reply.text(row))
            Press.Cancel -> reply?.cancel(row.draft)
            Press.Write -> write(row, reply)
            else -> onTask(press, row)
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

    private fun onTask(press: Press, row: Row) {
        when (press) {
            Press.NotMine -> tasks.dismiss(row, NOT_MINE)
            Press.Add -> tasks.accept(row)
            else -> opens.open(Opens.Task(row))
        }
    }
}

// The ask or the task a card is about.
private fun rowOf(card: Card): Row? = when (card) {
    is Card.Due -> card.row
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat -> null
        is Need.Ask -> n.row
        is Need.Confirm -> n.row
    }
    else -> null
}

private fun awayName(card: Card): String = when (card) {
    is Card.Due -> taskTitle(card.row)
    is Card.Chats -> "The chats"
    is Card.Same -> card.rows.group.same.name
    is Card.Broken -> if (isCalendar(card.row.id)) "The calendar" else card.row.text.substringBefore(": ")
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat -> chatName(n.chat)
        is Need.Ask -> shortPerson(n.row)
        is Need.Confirm -> needTitle(n)
    }
    else -> "It"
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

    // The chats and connections put off on this phone, by card, and until when.
    var away by mutableStateOf(kv.decodeOrKeep("thread.away", serializer, emptyMap()))
        private set

    // What was tapped in the brief, on top until it is handled.
    private var top by mutableStateOf(kv.decodeOrKeep("thread.chosen", String.serializer().nullable, null))
    var chosen: String?
        get() = top
        set(value) {
            top = value
            kv.put("thread.chosen", protocolJson.encodeToString(String.serializer().nullable, value))
        }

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

    fun putOff(key: String, until: Long, now: Long) = saveAway(away.filterValues { it > now } + (key to until))

    fun back(key: String) = saveAway(away - key)

    private fun saveAway(next: Map<String, Long>) {
        away = next
        kv.put("thread.away", protocolJson.encodeToString(serializer, next))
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
