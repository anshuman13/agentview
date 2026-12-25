package no.pradhan.agentview.nativeapp.sessions.all

import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.SessionEntry
import no.pradhan.agentview.nativeapp.sessions.SessionGroups
import no.pradhan.agentview.nativeapp.sessions.closed
import no.pradhan.agentview.nativeapp.sessions.mark
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.sessions.rowAge
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// What the All chats page lists and asks. The same as desktop/app/src/sidebar/all/rules.rs, with the cases in
// shared/fixtures/all-chats.json.

// Its label, and what stands there without a chat.
enum class Filter(val label: String, val nothing: String) {
    All("All", "No chats yet"),
    Needs("Needs you", "Nothing needs you"),
    Working("Working", "No chat is working"),
    Failed("Failed", "No chat failed"),
    Archived("Archived", "No archived chats");

    // Archived chats show in Archived, and in what a search in All finds.
    fun takes(chat: AnyChat, searching: Boolean) = when (this) {
        All -> searching || !chat.archived
        Needs -> chat.state == ChatState.Needs
        Working -> chat.state == ChatState.Running
        Failed -> chat.state == ChatState.Failed
        Archived -> chat.archived
    }
}

// An open, closed or archived chat; at is when it was last used and hit what a search found in it.
data class AnyChat(
    val id: String,
    val title: String,
    val at: Long,
    val state: ChatState? = null,
    val archived: Boolean = false,
    val entry: SessionEntry? = null,
    val hit: MessageHit? = null
)

// Every chat has its own row here, also a build that the lists fold into the chat that started it.
fun everyChat(groups: SessionGroups, bin: List<BinnedSession>): List<AnyChat> {
    val rows = groups.all.map { e -> AnyChat(e.sessionId ?: e.chat.id, e.chat.title, e.at, e.mark(), entry = e) }
    val builds = groups.all.flatMap { it.row?.folded.orEmpty() }.map { s ->
        val chat = s.closed()
        AnyChat(s.sessionId, s.title, s.lastModified, SessionEntry(chat, false, null, s, true, s.cwd).mark())
    }
    val archived = bin.map { AnyChat(it.sessionId, it.title, it.lastModified, archived = true) }
    return (rows + builds + archived).distinctBy { it.id }
}

// The chats that show, the last used first: by the filter, and in a search those with every word in their name or
// a hit.
fun found(chats: List<AnyChat>, hits: List<MessageHit>, query: String, filter: Filter): List<AnyChat> {
    val words = queryWords(query)
    val taken = chats.filter { filter.takes(it, words.isNotEmpty()) }.sortedByDescending { it.at }
    if (words.isEmpty()) return taken
    return taken.map { c -> c.copy(hit = hits.firstOrNull { it.sessionId == c.id || it.parentId == c.id }) }
        .filter { it.hit != null || matchesWords(words, it.title) }
}

private const val BEFORE_HIT = 12

// The found line from just before the words, since a phone shows only the start of it.
fun hitLine(text: String, query: String): String {
    val places = (listOf(query.trim()) + queryWords(query)).map { text.indexOf(it, ignoreCase = true) }
    // All the words together, else the first one that is there.
    val at = places.first().takeIf { it >= 0 } ?: places.filter { it >= 0 }.minOrNull() ?: 0
    if (at <= BEFORE_HIT) return text
    val space = text.indexOf(' ', at - BEFORE_HIT)
    return "…" + text.substring(if (space in 0 until at) space + 1 else at - BEFORE_HIT)
}

// open is how it stands until you fold it yourself.
data class TimeGroup<T>(val label: String, val open: Boolean, val rows: List<T>)

private const val LAST_DAYS = 7
private const val LAST_LABEL = "Last 7 days"
private val MONTH = DateTimeFormatter.ofPattern("MMMM", Locale.ENGLISH)
private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
private val DAY_AND_YEAR = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

private fun dayOf(at: Long): LocalDate = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDate()

private fun label(day: LocalDate, today: LocalDate): String {
    val days = ChronoUnit.DAYS.between(day, today)
    return when {
        days <= 0 -> "Today"
        days <= LAST_DAYS -> LAST_LABEL
        day.year != today.year -> "${day.year}"
        day.month == today.month -> MONTH.format(day)
        today.monthValue == 2 -> "${today.year}, January"
        else -> "${today.year}, January to ${MONTH.format(today.minusMonths(1))}"
    }
}

// By time, from the last used on. Today and the last 7 days are open, and so is the newest group; older ones are
// closed.
fun <T> timeGroups(rows: List<T>, now: Long, at: (T) -> Long): List<TimeGroup<T>> {
    val today = dayOf(now)
    return rows.groupBy { label(dayOf(at(it)), today) }.entries
        .mapIndexed { i, (label, of) -> TimeGroup(label, i == 0 || label == LAST_LABEL, of) }
}

// "5m" today, else "14 Dec", with the year when it is not this one.
fun usedAt(at: Long, now: Long): String {
    val (day, today) = dayOf(at) to dayOf(now)
    return if (day == today) rowAge(at, now) else dayText(at, now)
}

// "14 Dec", with the year when it is not this one.
fun dayText(at: Long, now: Long): String {
    val day = dayOf(at)
    return (if (day.year == dayOf(now).year) DAY else DAY_AND_YEAR).format(day)
}

private const val NAMED = 3

data class DeleteQuestion(val title: String, val text: String)

// What Delete for good asks. Without a count it is about every archived chat, and unmerged are the names of those with
// work that is not merged.
fun deleteQuestion(count: Int?, unmerged: List<String>): DeleteQuestion {
    val title = when (count) {
        null -> "Delete all archived chats for good?"
        1 -> "Delete this chat for good?"
        else -> "Delete ${plural(count, "chat")} for good?"
    }
    val rest = if (count == 1) {
        "It can’t be restored after this. The files it changed in your project stay."
    } else {
        "They can’t be restored after this. The files they changed in your project stay."
    }
    if (unmerged.isEmpty()) return DeleteQuestion(title, rest)
    val more = unmerged.size - NAMED
    val others = if (more > 0) listOf("$more more") else emptyList()
    val names = unmerged.take(NAMED).map { "“${it.ifBlank { UNTITLED }}”" } + others
    val who = listOf(names.dropLast(1).joinToString(", "), names.last()).filter(String::isNotEmpty)
        .joinToString(" and ")
    val have = if (unmerged.size == 1) "has" else "have"
    return DeleteQuestion(title, "$who $have changes that are not merged, and they are deleted too. $rest")
}
