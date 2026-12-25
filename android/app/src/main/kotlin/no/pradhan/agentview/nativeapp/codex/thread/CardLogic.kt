package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.ReplyPlace
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.canMarkNotDone
import no.pradhan.agentview.nativeapp.codex.decides
import no.pradhan.agentview.nativeapp.codex.meetings.joinLink
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.comingMeetings
import no.pradhan.agentview.nativeapp.codex.overview.homeNeeds
import no.pradhan.agentview.nativeapp.codex.overview.taskKey
import no.pradhan.agentview.nativeapp.codex.replyPlace
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.rowAsk
import no.pradhan.agentview.nativeapp.ui.ButtonVariant

// What Mordin says first: one card at a time under the stored messages, in what order, and the buttons of each.
//
// A new kind of card is one more Card here, its place in cardsOf, and a branch in buttonsOf, sentenceOf and cardWords
// (CardText.kt), which do not compile without it. A button of its own is a Press with a branch in CardDoes.press. What
// only that kind draws goes in CardBody (CardView.kt).

// A meeting that starts within this time comes first.
private const val SOON_MS = 30 * MINUTE_MS

// How long after its start a meeting you have not joined keeps its card.
private const val LATE_JOIN_MS = 10 * MINUTE_MS

sealed interface Card {
    val key: String

    // The meeting that is about to start, with what matters for it.
    data class Meeting(val row: Row, val before: List<StepLine> = emptyList()) : Card {
        override val key get() = "meeting:${row.key}"
    }

    // The first of what needs you.
    data class Waits(val need: Need.Home) : Card {
        override val key get() = need.key
    }

    // A meeting whose summary is ready, with the actions for you. Those Mordin was sure of are tasks already.
    data class After(val row: Row, val actions: List<Row>) : Card {
        override val key get() = "after:${row.key}"
        val toAdd get() = actions.filter { it.status == "suggested" }
    }

    // A task that may be done.
    data class Unsure(val row: Row) : Card {
        override val key get() = taskKey(row.key)
    }
}

// The synced rows the cards are made from.
class CardRows(
    val chats: List<LiveChat>,
    val items: List<Row>,
    val meetings: List<Row>,
    val briefs: List<Row> = emptyList()
)

// card is null when nothing needs you; more is how many wait behind it, and next the meeting after now.
class Front(val card: Card?, val more: Int, val next: Row?)

private fun cardsOf(
    soon: Card?,
    after: List<Card.After>,
    needs: List<Need.Home>,
    unsure: List<Row>,
    writing: String?
): List<Card> {
    val listed = after.flatMap(::listedIn)
    val maybe = unsure.map(Card::Unsure).associateBy { it.key }
    val waits = needs.map { n -> maybe[n.key].takeIf { n.key != writing } ?: Card.Waits(n) }
    val more = maybe.values.filter { u -> needs.none { it.key == u.key } }
    // A chat that waits holds up work; a finished meeting does not.
    val (chats, rest) = (waits + more).filter { it.key !in listed }
        .partition { it is Card.Waits && it.need is Need.Chat }
    return listOfNotNull(soon) + chats + after + rest
}

// The keys of what a card shows.
private fun listedIn(card: Card?) =
    if (card is Card.After) card.toAdd.map { taskKey(it.key) } else listOfNotNull(card?.key)

private fun unsureOf(items: List<Row>, profile: String?, now: Long) = items.filter {
    !it.deleted && canMarkNotDone(it) && matchesProfile(profile, it) && (it.snoozedUntil ?: 0L) <= now
}

// Without a link there is nothing to join late.
private fun canStillJoin(m: Row, now: Long): Boolean {
    val left = (m.startsAt ?: 0L) - now
    return left in 1..SOON_MS || (left in -LATE_JOIN_MS..0 && joinLink(m) != null)
}

// joined: the meetings whose Join was tapped, so the next card took their place. said: the ones that are over and that
// you are done with. writing: the card whose reply is being written, changed or sent, which stays until it went out.
fun frontOf(
    rows: CardRows,
    profile: String?,
    now: Long,
    joined: Set<String> = emptySet(),
    writing: String? = null,
    said: Set<String> = emptySet()
): Front {
    val near = comingMeetings(rows.meetings, profile, now).filterNot(::allDay)
    val ahead = near.filter { (it.startsAt ?: 0L) > now }
    val soon = near.firstOrNull { it.key !in joined && canStillJoin(it, now) }
        ?.let { Card.Meeting(it, beforeLines(it, rows, now)) }
    val needs = homeNeeds(rows.chats, rows.items, profile, now)
    val unsure = unsureOf(rows.items, profile, now)
    val cards = cardsOf(soon, afterCards(rows, profile, now, said), needs, unsure, writing)
    val card = cards.firstOrNull { it.key == writing } ?: cards.firstOrNull()
    val listed = listedIn(card)
    return Front(card, needs.count { it.key !in listed }, ahead.firstOrNull())
}

enum class Press(val label: String) {
    Join("Join"),
    Later("Later"),
    Edit("Edit"),
    Cancel("Cancel"),
    Send("Send"),

    // Its button says who: "Ask Alan first".
    AskFirst("Ask first"),
    Undo("Undo"),
    Write("Write a reply"),
    OpenTask("Open task"),
    Deny("Deny"),
    Allow("Allow"),
    OpenChat("Open chat"),
    NotMine("Not mine"),
    Add("Add"),
    Choose("Choose"),
    AddBoth("Add both"),
    AddAll("Add all"),
    AddNone("Add none"),
    Ok("OK"),
    NotDone("Not done"),
    Done("Done")
}

// After a tap on Send there is only Undo, until the reply goes out.
fun sendingButtons(sending: Sending) = if (sending is Sending.Waits) listOf(Press.Undo) else emptyList()

// From left to right; the last one is filled, so that is what you most likely want.
fun buttonsOf(
    card: Card,
    readOnly: Boolean,
    editing: Boolean = false,
    asks: Boolean = false
): List<Press> = when (card) {
    is Card.Meeting -> if (joinLink(card.row) != null) listOf(Press.Join) else emptyList()
    is Card.After -> afterButtons(card.toAdd.size)
    is Card.Unsure -> listOf(Press.NotDone, Press.Done)
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat ->
            if (n.chat.rowAsk(readOnly) != null) listOf(Press.Deny, Press.Allow) else listOf(Press.OpenChat)
        is Need.Ask -> askButtons(n, editing, asks)
        is Need.Confirm -> listOf(Press.NotMine, Press.Later, Press.Add)
    }
}

// asks: somebody has to be asked before the reply is true. Edit is then on the task, which a tap on the card opens.
private fun askButtons(n: Need.Ask, editing: Boolean, asks: Boolean): List<Press> {
    return when {
        editing -> listOf(Press.Cancel, Press.Send)
        n.drafted && asks -> listOf(Press.Later, Press.AskFirst, Press.Send)
        // Its draft assumes what you would decide, so Send is not the button to press without reading.
        n.drafted && decides(n.row) -> listOf(Press.Later, Press.Send, Press.Edit)
        n.drafted -> listOf(Press.Later, Press.Edit, Press.Send)
        replyPlace(n.row) == ReplyPlace.None -> listOf(Press.Later, Press.OpenTask)
        else -> listOf(Press.Later, Press.Write)
    }
}

// The last is filled and the one before it outlined; a third is only its text.
fun variantOf(index: Int, count: Int) = when (count - index) {
    1 -> ButtonVariant.Filled
    2 -> ButtonVariant.Outlined
    else -> ButtonVariant.Plain
}
