package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.isSaid
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.NeedsRow
import no.pradhan.agentview.nativeapp.sessions.needsYou

// Which rows Home shows, and in what order: chats that need you or finished, asks from people, Today, then tasks
// without a date.

const val CHATS_SHOWN = 3
const val ASKS_SHOWN = 5
const val UNDATED_SHOWN = 5
private const val CHAT_TEXT_MAX = 60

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

// The chats Home starts with. Running ones are only counted, in the status line.
fun homeChats(chats: List<LiveChat>): Cut<NeedsRow> =
    cut(needsYou(chats).filter { it.state != ChatState.Running }, CHATS_SHOWN)

// What the chat asks or why its run waits, or what it last said, on one line.
fun homeChatText(r: NeedsRow): String {
    val c = r.chat
    val (said, plain) = when (r.state) {
        ChatState.Needs -> (c.ask ?: c.run?.why) to "Needs you"
        // Its last reply is from before the failure.
        ChatState.Failed -> null to "Failed"
        else -> c.last to "Finished"
    }
    val line = said.orEmpty().lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return plain
    return if (line.length > CHAT_TEXT_MAX) line.take(CHAT_TEXT_MAX).trimEnd() + "..." else line
}

fun calendarsText(n: Int) = if (n == 1) "1 calendar not syncing" else "$n calendars not syncing"
