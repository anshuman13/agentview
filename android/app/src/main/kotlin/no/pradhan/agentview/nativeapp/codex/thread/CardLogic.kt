package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.ReplyPlace
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.decides
import no.pradhan.agentview.nativeapp.codex.meetings.joinLink
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.comingMeetings
import no.pradhan.agentview.nativeapp.codex.overview.homeNeeds
import no.pradhan.agentview.nativeapp.codex.replyPlace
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

sealed interface Card {
    val key: String

    // The meeting that is on or about to start.
    data class Meeting(val row: Row) : Card {
        override val key get() = "meeting:${row.key}"
    }

    // The first of what needs you.
    data class Waits(val need: Need.Home) : Card {
        override val key get() = need.key
    }
}

// The synced rows the cards are made from.
class CardRows(val chats: List<LiveChat>, val items: List<Row>, val meetings: List<Row>)

// card is null when nothing needs you; more is how many wait behind it, and next the meeting after now.
class Front(val card: Card?, val more: Int, val next: Row?)

private fun cardsOf(rows: CardRows, profile: String?, now: Long, soon: Row?): List<Card> =
    listOfNotNull(soon?.let(Card::Meeting)) + homeNeeds(rows.chats, rows.items, profile, now).map(Card::Waits)

// joined: the meetings whose Join was tapped, so the next card took their place. writing: the card whose reply is being
// written, changed or sent, which stays until it went out.
fun frontOf(
    rows: CardRows,
    profile: String?,
    now: Long,
    joined: Set<String> = emptySet(),
    writing: String? = null
): Front {
    val ahead = comingMeetings(rows.meetings, profile, now).filterNot(::allDay)
    val soon = ahead.firstOrNull { (it.startsAt ?: 0L) - now <= SOON_MS && it.key !in joined }
    val cards = cardsOf(rows, profile, now, soon)
    return Front(
        cards.firstOrNull { it.key == writing } ?: cards.firstOrNull(),
        maxOf(0, cards.size - 1),
        ahead.firstOrNull { (it.startsAt ?: 0L) > now }
    )
}

enum class Press(val label: String) {
    Join("Join"),
    Later("Later"),
    Edit("Edit"),
    Cancel("Cancel"),
    Send("Send"),
    Undo("Undo"),
    SendNote("Send note"),
    Write("Write a reply"),
    OpenTask("Open task"),
    Deny("Deny"),
    Allow("Allow"),
    OpenChat("Open chat"),
    NotMine("Not mine"),
    Add("Add")
}

// After a tap on Send there is only Undo, until the reply goes out.
fun sendingButtons(sending: Sending) = if (sending is Sending.Waits) listOf(Press.Undo) else emptyList()

// From left to right; the last one is filled, so that is what you most likely want.
fun buttonsOf(card: Card, readOnly: Boolean, editing: Boolean = false): List<Press> = when (card) {
    is Card.Meeting -> if (joinLink(card.row) != null) listOf(Press.Join) else emptyList()
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat ->
            if (n.chat.rowAsk(readOnly) != null) listOf(Press.Deny, Press.Allow) else listOf(Press.OpenChat)
        is Need.Ask -> askButtons(n, editing)
        is Need.Confirm -> listOf(Press.NotMine, Press.Later, Press.Add)
    }
}

private fun askButtons(n: Need.Ask, editing: Boolean): List<Press> {
    val send = if (decides(n.row)) Press.SendNote else Press.Send
    return when {
        editing -> listOf(Press.Cancel, send)
        // A holding note is not the answer, so it is not the button to press.
        n.drafted && decides(n.row) -> listOf(Press.Later, send, Press.Edit)
        n.drafted -> listOf(Press.Later, Press.Edit, send)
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
