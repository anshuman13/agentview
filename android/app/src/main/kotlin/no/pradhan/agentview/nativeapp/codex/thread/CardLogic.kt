package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.AskFirst
import no.pradhan.agentview.nativeapp.codex.ReplyPlace
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.canMarkNotDone
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.decides
import no.pradhan.agentview.nativeapp.codex.meetings.joinLink
import no.pradhan.agentview.nativeapp.codex.overview.CHATS
import no.pradhan.agentview.nativeapp.codex.overview.FULL
import no.pradhan.agentview.nativeapp.codex.overview.FullAccounts
import no.pradhan.agentview.nativeapp.codex.overview.Meet
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.NeedKind
import no.pradhan.agentview.nativeapp.codex.overview.OFFLINE
import no.pradhan.agentview.nativeapp.codex.overview.Waiter
import no.pradhan.agentview.nativeapp.codex.overview.Waiting
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.briefToday
import no.pradhan.agentview.nativeapp.codex.overview.comingMeetings
import no.pradhan.agentview.nativeapp.codex.overview.firstOf
import no.pradhan.agentview.nativeapp.codex.overview.focusOf
import no.pradhan.agentview.nativeapp.codex.overview.homeNeeds
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.overview.taskKey
import no.pradhan.agentview.nativeapp.codex.replyPlace
import no.pradhan.agentview.nativeapp.codex.same.SameRows
import no.pradhan.agentview.nativeapp.codex.same.sameRows
import no.pradhan.agentview.nativeapp.codex.setup.SetupRow
import no.pradhan.agentview.nativeapp.codex.setup.button
import no.pradhan.agentview.nativeapp.codex.setup.fixLabel
import no.pradhan.agentview.nativeapp.codex.tasks.GO_THROUGH_THEM
import no.pradhan.agentview.nativeapp.codex.tasks.OldAsk
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.oldAsk
import no.pradhan.agentview.nativeapp.codex.tasks.waitsForAnswer
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.rowAsk
import no.pradhan.agentview.nativeapp.ui.ButtonVariant

// What Mordin says first: one card at a time under the stored messages, in what order, and the buttons of each.
//
// A new kind of card is one more Card here, its place in frontOf, and a branch in buttonsOf, sentenceOf and cardWords
// (CardText.kt), which do not compile without it. A button of its own is a Press with a branch in CardDoes.press. What
// only that kind draws goes in CardBody (CardView.kt).

sealed interface Card {
    val key: String

    // Mordin's Mac does not answer. synced is when it last did; refused is when it answers and does not sync.
    data class Offline(val mac: String, val synced: Long, val refused: Boolean = false) : Card {
        override val key get() = OFFLINE
    }

    // Every account is at its limit.
    data class Full(val full: FullAccounts) : Card {
        override val key get() = FULL
    }

    // A part that needs a new sign-in or fails. checked is when it last worked.
    data class Broken(val row: SetupRow, val checked: Long? = null) : Card {
        override val key get() = "setup:${row.id}"
    }

    // The meeting that is about to start, with what matters for it, or the one you joined.
    data class Meeting(val row: Row, val before: List<StepLine> = emptyList(), val joined: Boolean = false) : Card {
        override val key get() = "meeting:${row.key}"
    }

    // The first of what needs you.
    data class Waits(val need: Need.Home) : Card {
        override val key get() = need.key
    }

    // Several people who get one reply.
    data class Same(val rows: SameRows) : Card {
        override val key get() = rows.key
    }

    // A meeting whose summary is ready, with the actions for you. Those Mordin was sure of are tasks already.
    data class After(val row: Row, val actions: List<Row>) : Card {
        override val key get() = "after:${row.key}"
        val toAdd get() = actions.filter { it.status == "suggested" }
    }

    // A task of the morning brief that is due. slot is free time ahead that can be kept for it.
    data class Due(val row: Row, val why: String, val slot: Pair<Long, Long>?) : Card {
        override val key get() = taskKey(row.key)
    }

    // The chats of the morning brief, as long as more than one waits.
    data class Chats(val chats: List<LiveChat>) : Card {
        override val key get() = CHATS
    }

    // A task that kept sliding from day to day, or the line about many of them. Tasks asks the same.
    data class Old(val ask: OldAsk) : Card {
        override val key get() = if (ask is OldAsk.One) taskKey(ask.row.key) else "old"
    }

    // A task that may be done.
    data class Unsure(val row: Row) : Card {
        override val key get() = taskKey(row.key)
    }
}

// The synced rows the cards are made from.
data class CardRows(
    val chats: List<LiveChat>,
    val items: List<Row>,
    val meetings: List<Row>,
    val briefs: List<Row> = emptyList()
)

// What is in the way of everything else, and what was put off, by the key of its card. chosen is what was tapped in the
// brief, which is on top until it is handled.
class Around(
    val offline: Card.Offline? = null,
    val full: FullAccounts? = null,
    val broken: List<Card.Broken> = emptyList(),
    val away: Map<String, Long> = emptyMap(),
    val chosen: String? = null
)

private fun listedIn(card: Card.After) = card.toAdd.map { taskKey(it.key) }

private fun unsureOf(items: List<Row>, profile: String?, now: Long) = items.filter {
    !it.deleted && !waitsForAnswer(it) && canMarkNotDone(it) && matchesProfile(profile, it) &&
        (it.snoozedUntil ?: 0L) <= now
}

private fun kindOf(n: Need.Home) = when (n) {
    is Need.Chat -> NeedKind.Chat
    is Need.Ask -> if (n.drafted) NeedKind.Drafted else NeedKind.Ask
    is Need.Confirm -> NeedKind.Confirm
}

private fun waiterOf(n: Need.Home, same: List<SameRows>): Waiter {
    val row = (n as? Need.Ask)?.row ?: return Waiter(n.key, kindOf(n), n.at)
    val follows = same.firstOrNull { s -> s.more.any { it.key == row.key } }?.key
    return Waiter(n.key, kindOf(n), n.at, focusOf(row)?.by, follows)
}

// Each card with its place among what waits.
private fun waitersOf(
    needs: List<Need.Home>,
    after: List<Card.After>,
    unsure: List<Row>,
    same: List<SameRows>,
    writing: String?
): List<Pair<Card, Waiter>> {
    // The request that is written on keeps its own card.
    val together = same.filter { s -> s.send.none { taskKey(it.key) == writing } }
    val listed = after.flatMap(::listedIn) + together.flatMap { s -> s.send.map { taskKey(it.key) } }
    val maybe = unsure.map(Card::Unsure).associateBy { it.key }
    // An ask it is unsure about keeps the place of the ask.
    val asked = needs.map { n ->
        (maybe[n.key].takeIf { n.key != writing } ?: Card.Waits(n)) to waiterOf(n, together)
    }
    val more = (maybe - needs.map { it.key }.toSet()).values
        .map { it to Waiter(it.key, NeedKind.Unsure, it.row.madeAt) }
    // The one that ended first is the first.
    val over = after.map { it to Waiter(it.key, NeedKind.After, -(it.row.endsAt ?: it.row.startsAt ?: 0L)) }
    val groups = together.map { Card.Same(it) to Waiter(it.key, NeedKind.Drafted, it.at, it.by) }
    return over + groups + (asked + more).filter { it.second.key !in listed }
}

// What waits, each with its place.
private fun waitsNow(
    rows: CardRows,
    profile: String?,
    now: Long,
    writing: String?,
    said: Set<String>,
    away: Map<String, Long>
): List<Pair<Card, Waiter>> {
    val needs = homeNeeds(rows.chats, rows.items, profile, now).filter { (away[it.key] ?: 0L) <= now }
    val up = needs.map { it.key }.toSet()
    // It comes up with the first of its requests.
    val same = sameRows(rows.items.filter { matchesProfile(profile, it) }, now).filter { s ->
        s.send.any { taskKey(it.key) in up }
    }
    val after = afterCards(rows, profile, now, said)
    val old = oldAsk(rows.items, profile)?.let(Card::Old)?.let { it to Waiter(it.key, NeedKind.Old, 0L) }
    val waits = waitersOf(needs, after, unsureOf(rows.items, profile, now), same, writing) + listOfNotNull(old)
    return byBrief(waits, briefToday(rows.briefs, profile, now).orEmpty(), rows.items, now)
}

fun cardsNow(rows: CardRows, profile: String?, now: Long, said: Set<String>, away: Map<String, Long>): List<Card> =
    waitsNow(rows, profile, now, null, said, away).map { it.first }

// joined: the meetings whose Join was tapped, so the next card took their place. said: the ones that are over and that
// you are done with. writing: the card whose reply is being written, changed or sent, which stays until it went out.
fun frontOf(
    rows: CardRows,
    profile: String?,
    now: Long,
    joined: Set<String> = emptySet(),
    writing: String? = null,
    said: Set<String> = emptySet(),
    around: Around = Around()
): Card? {
    val near = comingMeetings(rows.meetings, profile, now).filterNot(::allDay)
        .map { Card.Meeting(it, joined = it.key in joined) }
    val waits = waitsNow(rows, profile, now, writing, said, around.away)
    val order = firstOf(
        Waiting(
            around.offline != null,
            around.full != null,
            around.broken.map { it.key },
            near.map { it.asMeet() },
            waits.map { it.second },
            around.away
        ),
        now
    )
    val cards = near + waits.map { it.first } + around.broken +
        listOfNotNull(around.offline, around.full?.let(Card::Full))
    val chosen = around.chosen?.takeIf { it in order }
    val keys = listOfNotNull(writing, chosen) + order
    val card = keys.firstNotNullOfOrNull { key -> cards.firstOrNull { it.key == key } }
    return if (card is Card.Meeting) card.copy(before = beforeLines(card.row, rows, now)) else card
}

private fun Card.Meeting.asMeet(): Meet {
    val starts = row.startsAt ?: 0L
    return Meet(key, starts, row.endsAt ?: starts, joinLink(row) != null, joined)
}

enum class Press(val label: String) {
    Join("Join"),
    OpenMeeting("Open the meeting"),
    Retry("Retry"),
    ShowWaits("Show what waits"),
    Today("All of today"),

    // Its button says what mends it: "Sign in".
    Fix("Fix"),

    // The answers of a question, which are what their buttons say.
    Pick("Answer"),
    Other("Other answer"),
    Later("Later"),
    Edit("Edit"),
    Cancel("Cancel"),
    Send("Send"),

    // Its button says who: "Ask Alan first".
    AskFirst("Ask first"),
    Undo("Undo"),
    CopyIt("Copy it"),
    Write("Write a reply"),
    ReadReply("Read the reply"),
    OpenTask("Open task"),
    Open("Open"),

    // Its button says when: "Keep 14:00 for it".
    Keep("Keep"),
    OpenFirst("Open the first"),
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
    Drop("Drop it"),
    AnotherDay("Another day"),
    DoToday("Do it today"),
    Through(GO_THROUGH_THEM),
    Done("Done")
}

// A reply that did not go out; a tap on its text writes it on.
val FAILED_BUTTONS = listOf(Press.CopyIt, Press.Retry)

// After a tap on Send there is only Undo, until the reply goes out.
fun sendingButtons(sending: Sending) = if (sending is Sending.Waits) listOf(Press.Undo) else emptyList()

// From left to right; the last one is filled, so that is what you most likely want.
fun buttonsOf(
    card: Card,
    readOnly: Boolean,
    editing: Boolean = false,
    asks: Boolean = false
): List<Press> = when (card) {
    is Card.Offline -> listOf(Press.Retry)
    is Card.Full -> listOf(Press.ShowWaits).filter { card.full.waits.isNotEmpty() }
    is Card.Broken -> listOfNotNull(Press.Later, Press.Fix.takeIf { !readOnly && card.row.button != null })
    is Card.Meeting -> meetingButtons(card)
    is Card.After -> afterButtons(card.toAdd.size)
    is Card.Unsure -> listOf(Press.NotDone, Press.Done)
    is Card.Old -> oldButtons(card.ask)
    is Card.Same -> listOf(Press.Later, Press.ReadReply)
    is Card.Due -> listOfNotNull(Press.Later, Press.Open, Press.Keep.takeIf { card.slot != null })
    is Card.Chats -> listOf(Press.Later, Press.OpenFirst)
    is Card.Waits -> waitsButtons(card.need, readOnly, editing, asks)
}

private fun oldButtons(ask: OldAsk) = when (ask) {
    is OldAsk.One -> listOf(Press.Drop, Press.AnotherDay, Press.DoToday)
    is OldAsk.Many -> listOf(Press.Through)
}

private fun meetingButtons(card: Card.Meeting) = when {
    card.joined -> listOf(Press.OpenMeeting)
    joinLink(card.row) != null -> listOf(Press.Join)
    else -> emptyList()
}

private fun waitsButtons(n: Need.Home, readOnly: Boolean, editing: Boolean, asks: Boolean) = when (n) {
    is Need.Chat -> chatButtons(n.chat, readOnly)
    is Need.Ask -> askButtons(n, editing, asks)
    is Need.Confirm -> listOf(Press.NotMine, Press.Later, Press.Add)
}

private fun chatButtons(c: LiveChat, readOnly: Boolean): List<Press> {
    val pick = c.pickOf(readOnly)
    val ask = c.rowAsk(readOnly)
    return when {
        pick != null -> listOfNotNull(Press.Other.takeIf { pick.options.size > 1 }, Press.Later, Press.Pick)
        ask != null -> listOf(Press.Deny, Press.Later, if (ask.allow) Press.Allow else Press.Open)
        else -> listOf(Press.Later, Press.OpenChat)
    }
}

// What the buttons say that name what they are about.
fun labelsOf(card: Card, first: AskFirst? = null): Map<Press, String> = buildMap {
    if (first != null) put(Press.AskFirst, first.label)
    ((card as? Card.Waits)?.need as? Need.Chat)?.chat?.pickOf(readOnly = false)?.options?.let { o ->
        put(Press.Pick, o.first().label)
        o.getOrNull(1)?.let { put(Press.Other, it.label) }
    }
    (card as? Card.Due)?.slot?.let { put(Press.Keep, "Keep ${clock(it.first)} for it") }
    (card as? Card.Broken)?.row?.button?.let { put(Press.Fix, fixLabel(it)) }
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

// Whose answer has a time by which it is needed, and that time.
fun neededBy(card: Card): Pair<String, Long>? = when (card) {
    is Card.Same -> card.rows.by?.let { "Somebody" to it }
    is Card.Waits -> (card.need as? Need.Ask)?.row?.let { r -> focusOf(r)?.by?.let { shortPerson(r) to it } }
    else -> null
}

// None of these is what you most likely want when it stands alone.
private val NEVER_FILLED =
    setOf(Press.Undo, Press.OpenMeeting, Press.Retry, Press.ShowWaits, Press.Today, Press.Through)

fun variantOf(press: Press, index: Int, count: Int) = when {
    // About a task that kept sliding no answer is more likely than another.
    index < count - 1 || press == Press.DoToday -> ButtonVariant.Outlined
    count == 1 && press in NEVER_FILLED -> ButtonVariant.Outlined
    else -> ButtonVariant.Filled
}

// The last is filled and the one before it outlined; a third is only its text.
fun variantOf(index: Int, count: Int) = when (count - index) {
    1 -> ButtonVariant.Filled
    2 -> ButtonVariant.Outlined
    else -> ButtonVariant.Plain
}
