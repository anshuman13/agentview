package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.isSaid
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf
import no.pradhan.agentview.nativeapp.net.LiveChat

// Which rows Home shows, and in what order: chats that wait on you, asks from people, Today, then tasks without a date.

const val CHATS_SHOWN = 3
const val ASKS_SHOWN = 5
const val UNDATED_SHOWN = 5
private const val CHAT_ASK_MAX = 60

// The rows shown and how many more there are.
class Cut<T>(val rows: List<T>, val more: Int)

fun <T> cut(rows: List<T>, max: Int) = Cut(rows.take(max), maxOf(0, rows.size - max))

private val ASK_SOURCES = setOf("slack", "gmail", "mail")

// Something a person asked for in Slack or mail. A date moves it to its day, as with any other task.
fun isAsk(r: Row) = !r.deleted && (r.status == "open" || r.status == "suggested") && r.at == null &&
    r.source in ASK_SOURCES && !isSaid(r) && !r.people.isNullOrBlank()

// people is "Ada Lovelace · DM" from Slack and the sender from mail.
fun askPerson(r: Row) = r.people.orEmpty().substringBefore(" · ").trim()

fun askPlace(r: Row) = r.people.orEmpty().substringAfter(" · ", "").trim()

// The newest asks, with the asks of one person together where that person's newest one stands.
fun homeAsks(items: List<Row>, profile: String?, now: Long): Cut<Row> {
    val asks = items.filter { isAsk(it) && matchesProfile(profile, it) && (it.snoozedUntil ?: 0L) <= now }
    val newest = cut(asks.sortedByDescending { it.madeAt }, ASKS_SHOWN)
    return Cut(newest.rows.groupBy { askPerson(it).lowercase() }.values.flatten(), newest.more)
}

// The other open tasks without a date, newest first.
fun homeUndated(items: List<Row>, profile: String?): Cut<Row> = cut(
    items.filter {
        !it.deleted && it.status == "open" && it.at == null && it.source != "calendar" && !isAsk(it) &&
            matchesProfile(profile, it)
    }.sortedByDescending { it.madeAt },
    UNDATED_SHOWN
)

// The thread Reply opens, or null to open the task: it holds the draft to send in Slack, or there is no link.
fun replyLink(r: Row): String? {
    val drafted = r.source == "slack" && suggestionsOf(r.draft, r.str("solutions")).isNotEmpty()
    return if (drafted) null else safeHref(r.sourceUrl)
}

// What a waiting chat asks, on one line, else why its run waits.
fun chatWaitText(c: LiveChat): String {
    val said = (c.ask ?: c.run?.why).orEmpty()
    val ask = said.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return "Needs you"
    return if (ask.length > CHAT_ASK_MAX) ask.take(CHAT_ASK_MAX).trimEnd() + "..." else ask
}

fun calendarsText(n: Int) = if (n == 1) "1 calendar not syncing" else "$n calendars not syncing"
