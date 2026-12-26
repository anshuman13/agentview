package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.decides
import no.pradhan.agentview.nativeapp.codex.maybeDone
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.dayInLine
import no.pradhan.agentview.nativeapp.codex.meetings.peopleOf
import no.pradhan.agentview.nativeapp.codex.overview.FullAccounts
import no.pradhan.agentview.nativeapp.codex.overview.HomeDay
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.askPerson
import no.pradhan.agentview.nativeapp.codex.overview.askPlace
import no.pradhan.agentview.nativeapp.codex.overview.askWords
import no.pradhan.agentview.nativeapp.codex.overview.focusOf
import no.pradhan.agentview.nativeapp.codex.overview.isCalendar
import no.pradhan.agentview.nativeapp.codex.overview.joined
import no.pradhan.agentview.nativeapp.codex.overview.needTitle
import no.pradhan.agentview.nativeapp.codex.overview.originOf
import no.pradhan.agentview.nativeapp.codex.overview.sentence
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.same.SameRows
import no.pradhan.agentview.nativeapp.codex.same.countWord
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.sessions.askText
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.sessions.rowAsk
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.plural

// The words of Mordin's cards, with fixed wording and no model.

private const val NOTHING = "Nothing needs you now."

// What Mordin says before a card; null when the card says it all.
fun sentenceOf(card: Card, now: Long, titles: (String) -> String?): String? = when (card) {
    is Card.Offline -> offlineSentence(card, now)
    is Card.Full -> fullSentence(card.full)
    is Card.Broken -> brokenSentence(card, now)
    is Card.Meeting -> meetingSentence(card, now)
    is Card.After -> afterSentence(card.row)
    is Card.Unsure -> maybeDone(card.row.tags, card.row.text)?.reason?.ifEmpty { null }?.let(::sentence)
    is Card.Same -> sameSentence(card.rows)
    is Card.Waits -> when (val n = card.need) {
        is Need.Chat -> chatSentence(n.chat)
        is Need.Ask -> askSentence(n)
        is Need.Confirm -> foundSentence(originOf(n.row, titles))
    }
}

private fun offlineSentence(card: Card.Offline, now: Long): String {
    val what = if (card.refused) "Mordin could not sync." else "${card.mac} does not answer."
    if (card.synced == 0L) return what
    val day = if (sameDay(card.synced, now)) "" else "${dayInLine(card.synced, now)} "
    return "$what As it was ${day}at ${clock(card.synced)}."
}

private fun fullSentence(full: FullAccounts): String {
    val who = when (full.accounts) {
        1 -> "Your account is"
        2 -> "Both accounts are"
        else -> "All accounts are"
    }
    return "$who full until ${clock(full.until)}. Slack, meetings and routines wait."
}

// "The work calendar does not sync: no answer" is what is wrong and why. A calendar says what it means for you.
private fun brokenSentence(card: Card.Broken, now: Long): String {
    val head = sentence(card.row.text.substringBefore(": "))
    val why = card.row.text.substringAfter(": ", "").trim()
    if (!isCalendar(card.row.id) || card.checked == null) {
        return if (why.isEmpty()) head else "$head ${sentence(why).replaceFirstChar(Char::uppercase)}"
    }
    val day = if (sameDay(card.checked, now)) "" else "${dayInLine(card.checked, now)} "
    return "$head Meetings are as they were ${day}at ${clock(card.checked)}. New ones are missing until then."
}

fun chatName(c: LiveChat) = c.title.ifBlank { "A chat" }

// What a permission wants to run is on its card.
private fun chatSentence(c: LiveChat): String {
    val says = if (c.asked is Pending.Question) "has a question." else "waits for you."
    val asks = c.askText().takeIf { it.isNotEmpty() && c.rowAsk(readOnly = false) == null }
    return listOfNotNull("${chatName(c)} $says", asks?.let(::sentence)).joinToString(" ")
}

// from is "Weekly sync" or "Slack · Ada".
private fun foundSentence(from: String) =
    if (from.isEmpty()) "I found a task." else "I found a task in ${from.replace(" · ", " from ")}."

private fun meetingSentence(card: Card.Meeting, now: Long): String {
    val m = card.row
    val ends = m.endsAt
    if (card.joined && ends != null && (m.startsAt ?: 0L) <= now) {
        return "${meetingTitle(m)} is on until ${clock(ends)}."
    }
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

// "Four people ask the same. The posters are printed from them today."
private fun sameSentence(rows: SameRows) =
    listOfNotNull("${rows.group.count} people ask the same.", rows.why?.let(::sentence)).joinToString(" ")

// Why it matters now, when the question itself is on the card.
private fun askSentence(n: Need.Ask): String {
    val focus = focusOf(n.row)?.takeIf { it.ask != null }
    if (focus != null) return focus.why?.let(::sentence) ?: "${shortPerson(n.row)} asks."
    val (head, line) = askWords(shortPerson(n.row), askPerson(n.row), needTitle(n), n.row.text.orEmpty())
    return "$head. $line".trim()
}

private fun lateLine(n: Int) = when (n) {
    0 -> null
    1 -> "One task is late."
    else -> "${countWord(n)} tasks are late."
}

// Said when there is no card: "Nothing needs you now. Two tasks are late. Rollout review starts at 10:30." back is what
// works again, and title the name of a meeting by its key.
fun quietLine(day: HomeDay, now: Long, back: String? = null, title: (String) -> String?): String {
    if (day.empty) {
        return listOfNotNull(back, "Nothing is planned for today. What do you want to get done?").joinToString(" ")
    }
    val next = (day.before + day.after).firstOrNull { it.meeting && it.at > now }
    val starts = next?.let { n -> title(n.key)?.let { "$it starts at ${clock(n.at)}." } }
    return listOfNotNull(back, NOTHING, lateLine(day.late.size), starts).joinToString(" ")
}

// The time over the card is when it first came up; the day is said when the last message does not say it.
fun cardWhen(at: Long, last: Long?, now: Long): String =
    if (last != null && sameDay(last, now) && sameDay(at, now)) clock(at) else dayLine(at, now)

// A card's title, the muted line under it and its text; null when the sentence says it all. The text of a reply is not
// here: it is the draft, which reply names when the title is the question.
data class CardWords(val title: String, val line: String, val text: String? = null, val reply: String? = null)

fun cardWords(card: Card, now: Long, readOnly: Boolean, titles: (String) -> String?): CardWords? = when (card) {
    is Card.Offline, is Card.Full, is Card.Broken -> null
    is Card.Meeting -> if (card.joined) null else CardWords(meetingTitle(card.row), meetingLine(card.row))
    is Card.After -> CardWords(afterTitle(card), "From the meeting notes")
    is Card.Unsure -> CardWords(
        "Is this done?",
        "Your task ${taskTitle(card.row)}"
    )
    is Card.Same -> CardWords(card.rows.group.same.ask, card.rows.group.people)
    is Card.Waits -> {
        val n = card.need
        val ago = agoShort(n.at, now, " ago")
        when (n) {
            is Need.Chat -> n.chat.rowAsk(readOnly)?.let {
                CardWords(needTitle(n), joined(folderName(n.chat.cwd), ago), "${it.title}\n${it.subject}".trim())
            }
            is Need.Ask -> askCard(n)
            is Need.Confirm -> CardWords(needTitle(n), joined(originOf(n.row, titles), ago), messageOf(n.row))
        }
    }
}

// Its draft assumes what you would decide.
private fun askCard(n: Need.Ask): CardWords {
    val guess = n.drafted && decides(n.row)
    val label = if (guess) "Suggested reply, you decide" else "Your reply"
    val ask = focusOf(n.row)?.ask ?: return CardWords(label, "")
    val to = if (guess) label else "Your reply to ${shortPerson(n.row)}"
    return CardWords(ask, whereLine(n.row), reply = to)
}

// "Ada in #rollout", "Grace, direct message".
private fun whereLine(r: Row): String {
    val place = askPlace(r)
    return shortPerson(r) + when (place) {
        "" -> ""
        "DM" -> ", direct message"
        else -> " in $place"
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

// The message a task came from, unless its title already says it.
private fun messageOf(r: Row): String? =
    r.text?.trim()?.takeIf { it.isNotEmpty() && it != r.title?.trim() }
