package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.decides
import no.pradhan.agentview.nativeapp.codex.maybeDone
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.dayInLine
import no.pradhan.agentview.nativeapp.codex.meetings.peopleOf
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.askPerson
import no.pradhan.agentview.nativeapp.codex.overview.askPlace
import no.pradhan.agentview.nativeapp.codex.overview.joined
import no.pradhan.agentview.nativeapp.codex.overview.needTitle
import no.pradhan.agentview.nativeapp.codex.overview.originOf
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.tasks.channelOf
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.askText
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.sessions.rowAsk
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.plural

// The words of Mordin's cards, with fixed wording and no model.

private const val NOTHING = "Nothing needs you now."
private val ENDS = setOf('.', '?', '!', '…')

private fun sentence(text: String) = text.trim().let { if (it.lastOrNull() in ENDS) it else "$it." }

// What Mordin says before a card; null when the card says it all.
fun sentenceOf(card: Card, now: Long, titles: (String) -> String?): String? = when (card) {
    is Card.Meeting -> meetingSentence(card.row, now)
    is Card.After -> afterSentence(card.row)
    is Card.Unsure -> null
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat -> "${n.chat.title.ifBlank { "A chat" }} waits for you."
        is Need.Ask -> askSentence(n)
        is Need.Confirm -> foundSentence(originOf(n.row, titles))
    }
}

// from is "Weekly sync" or "Slack · Ada".
private fun foundSentence(from: String) =
    if (from.isEmpty()) "I found a task." else "I found a task in ${from.replace(" · ", " from ")}."

private fun meetingSentence(m: Row, now: Long): String {
    val left = (m.startsAt ?: now) - now
    val late = (-left / MINUTE_MS).toInt()
    val at = when {
        late > 0 -> "started ${plural(late, "minute")} ago"
        left <= 0 -> "starts now"
        else -> "starts in ${plural(((left + MINUTE_MS - 1) / MINUTE_MS).toInt(), "minute")}"
    }
    return "${meetingTitle(m)} $at."
}

// "Rollout review is done. You decided: Start on 18 January."
private fun afterSentence(m: Row): String {
    val decided = decisionsOf(m).joinToString(" ", transform = ::sentence)
    return "${meetingTitle(m)} is done." + if (decided.isEmpty()) "" else " You decided: $decided"
}

// "Ada asked: Can we wait?" A title such as "Reply to Ada, the login fails" says the person once.
private fun askedLine(who: String, title: String): String {
    // More capitalised words are the rest of the name.
    val name = "${Regex.escape(who)}(?: \\p{Lu}\\S*?)*"
    val rest = Regex("^(?i:reply|respond|answer) to $name(, |: | about )(.+)$").find(title)
        ?: return "$who asked: ${sentence(title)}"
    val (link, what) = rest.destructured
    val said = sentence(what)
    return if (link == " about ") "$who asked about $said" else "$who asked: ${said.replaceFirstChar(Char::uppercase)}"
}

// "Reply to Ada, Kim" names everyone who waits and says nothing more.
private fun onlyNames(title: String, people: String) =
    people.isNotEmpty() && Regex("^(?i:reply|respond|answer) to ${Regex.escape(people)}[.]?$").matches(title.trim())

private fun askSentence(n: Need.Ask): String {
    val who = shortPerson(n.row)
    val title = needTitle(n)
    val asked = if (onlyNames(title, askPerson(n.row))) "$who waits for a reply." else askedLine(who, title)
    return when {
        !n.drafted -> asked
        decides(n.row) -> "$asked I drafted a reply, but you decide."
        else -> "$asked I drafted a reply."
    }
}

// Said when there is no card: "Nothing needs you now. Your next meeting is tomorrow at 09:00."
fun quietLine(next: Row?, now: Long): String {
    val at = next?.startsAt ?: return NOTHING
    val day = if (daysFrom(at, now) in 0L..1L) dayInLine(at, now) else "on ${weekdayDate(at)}"
    return "$NOTHING Your next meeting is $day at ${clock(at)}."
}

// The line under a card, which opens Go through.
fun moreLine(more: Int): String? = when (more) {
    0 -> null
    1 -> "1 more needs you"
    else -> "$more more need you"
}

// The time over the card is when it first came up; the day is said when the last message does not say it.
fun cardWhen(at: Long, last: Long?, now: Long): String =
    if (last != null && sameDay(last, now) && sameDay(at, now)) clock(at) else dayLine(at, now)

// A card's title, the muted line under it and its text. The text of a drafted reply is not here: it is the draft.
data class CardWords(val title: String, val line: String, val text: String? = null)

fun cardWords(card: Card, now: Long, readOnly: Boolean, titles: (String) -> String?): CardWords = when (card) {
    is Card.Meeting -> CardWords(meetingTitle(card.row), meetingLine(card.row))
    is Card.After -> CardWords(afterTitle(card), "From the meeting notes")
    is Card.Unsure -> CardWords(
        "Is this done?",
        joined(taskTitle(card.row), maybeDone(card.row.tags, card.row.text)?.reason)
    )
    is Card.Waits -> {
        val n = card.need
        val ago = agoShort(n.at, now, " ago")
        when (n) {
            is Need.Chat -> CardWords(needTitle(n), joined(folderName(n.chat.cwd), ago), chatText(n.chat, readOnly))
            is Need.Ask -> CardWords(
                "Reply to ${shortPerson(n.row)}",
                joined(channelOf(n.row).label, askPlace(n.row), ago),
                if (n.drafted) null else messageOf(n.row)
            )
            is Need.Confirm -> CardWords(needTitle(n), joined(originOf(n.row, titles), ago), messageOf(n.row))
        }
    }
}

private fun afterTitle(card: Card.After) =
    if (card.actions.isEmpty()) meetingTitle(card.row) else "${plural(card.actions.size, "action")} for you"

// "10:00 to 10:45 · Room 4 · 5 people".
private fun meetingLine(m: Row): String {
    val people = peopleOf(m).size
    val hours = listOfNotNull(m.startsAt, m.endsAt).joinToString(" to ", transform = ::clock)
    return joined(hours, m.str("room"), if (people > 0) plural(people, "person", "people") else null)
}

// Everything it wants to run when it can be allowed here, else what it asks.
private fun chatText(c: LiveChat, readOnly: Boolean): String =
    c.rowAsk(readOnly)?.let { "${it.title}\n${it.subject}".trim() } ?: c.askText().ifEmpty { "Open the chat to go on" }

// The message a task came from, unless its title already says it.
private fun messageOf(r: Row): String? =
    r.text?.trim()?.takeIf { it.isNotEmpty() && it != r.title?.trim() }
