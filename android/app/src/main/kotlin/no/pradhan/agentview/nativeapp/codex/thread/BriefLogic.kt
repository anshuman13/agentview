package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.BriefLine
import no.pradhan.agentview.nativeapp.codex.overview.CHATS
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.NeedKind
import no.pradhan.agentview.nativeapp.codex.overview.Waiter
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.briefLeft
import no.pradhan.agentview.nativeapp.codex.overview.briefToday
import no.pradhan.agentview.nativeapp.codex.overview.dayMeetings
import no.pradhan.agentview.nativeapp.codex.overview.isCalendar
import no.pradhan.agentview.nativeapp.codex.overview.lastRead
import no.pradhan.agentview.nativeapp.codex.overview.nothingWaits
import no.pradhan.agentview.nativeapp.codex.overview.sentence
import no.pradhan.agentview.nativeapp.codex.overview.taskKey

// The morning brief: its sheet, and the place of its things among the cards.

// Where the sheet leads. start: the thread with this card on top, or with what is first.
internal class BriefLinks(val start: (String?) -> Unit, val today: () -> Unit, val close: () -> Unit)

private fun chatOf(card: Card) = ((card as? Card.Waits)?.need as? Need.Chat)?.chat

// A task that is due and has no time kept for it yet.
private fun dueOf(line: BriefLine, items: List<Row>, now: Long): Card.Due? {
    val open = items.firstOrNull { taskKey(it.key) == line.key && !it.deleted && it.status == "open" }
    val row = open?.takeIf { r ->
        val at = r.at ?: Long.MAX_VALUE
        at < dayEnd(now) && at != line.slot.firstOrNull() && (r.snoozedUntil ?: 0L) <= now
    } ?: return null
    return Card.Due(row, line.why, line.slot.takeIf { it.size == 2 && it[0] > now }?.let { it[0] to it[1] })
}

private fun placed(waits: List<Pair<Card, Waiter>>, key: String, n: Int) =
    waits.map { (card, w) -> card to if (w.key == key) w.copy(brief = n) else w }

// Gives what the brief names its place there. A task that is only due today is a card because the brief has it, and
// several chats are one card.
internal fun byBrief(
    waits: List<Pair<Card, Waiter>>,
    lines: List<BriefLine>,
    items: List<Row>,
    now: Long
): List<Pair<Card, Waiter>> = lines.fold(waits) { all, line ->
    if (line.key != CHATS) {
        val due = if (all.any { it.second.key == line.key }) null else dueOf(line, items, now)
        placed(all + listOfNotNull(due?.let { it to Waiter(it.key, NeedKind.Due, 0L) }), line.key, line.n)
    } else {
        val ours = all.filter { chatOf(it.first)?.id in line.chats }
        val chats = ours.mapNotNull { chatOf(it.first) }.sortedBy { line.chats.indexOf(it.id) }
        when (ours.size) {
            0 -> all
            1 -> placed(all, ours.single().second.key, line.n)
            else -> all - ours.toSet() + (Card.Chats(chats) to Waiter(CHATS, NeedKind.Chat, 0L, brief = line.n))
        }
    }
}

// What the sheet shows.
sealed interface BriefView {
    data object Loading : BriefView

    data object Failed : BriefView

    data class Quiet(val line: String) : BriefView

    data class Things(val lines: List<BriefLine>) : BriefView
}

private fun quietBrief(meetings: List<Row>, profile: String?, now: Long): String {
    val timed = dayMeetings(meetings, profile).filterNot(::allDay).sortedBy { it.startsAt }
    return nothingWaits(timed.map { meetingTitle(it) to (it.startsAt ?: 0L) }, now)
}

// waits: the cards there are now. loading: the brief is fetched.
fun briefView(rows: CardRows, waits: List<Card>, profile: String?, now: Long, loading: Boolean): BriefView {
    val lines = briefToday(rows.briefs, profile, now) ?: return if (loading) BriefView.Loading else BriefView.Failed
    val chats = waits.flatMap { (it as? Card.Chats)?.chats ?: listOfNotNull(chatOf(it)) }
    val left = briefLeft(lines, waits.map { it.key }.toSet(), chats.associate { it.id to chatName(it) })
    return if (left.isEmpty()) BriefView.Quiet(quietBrief(rows.meetings, profile, now)) else BriefView.Things(left)
}

// The card a line of the sheet leads to. One chat that is left has its own.
fun cardOf(line: BriefLine, waits: List<Card>): String {
    val one = waits.firstOrNull { chatOf(it)?.id in line.chats }
    return if (one == null || waits.any { it is Card.Chats }) line.key else one.key
}

// What could not be read, and what may be missing for it.
fun notRead(broken: Card.Broken, now: Long): Pair<String, String> {
    val (row, checked) = broken.row to broken.checked
    if (isCalendar(row.id) && checked != null) {
        val read = lastRead(row.id.substringAfterLast(':'), checked, now)
        return read to "A meeting made since then is missing here."
    }
    val why = row.text.substringAfter(": ", "").trim()
    return sentence(row.text.substringBefore(": ")) to
        if (why.isEmpty()) "" else sentence(why).replaceFirstChar(Char::uppercase)
}
