package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.codex.whenText
import java.net.URI

// The words of the thread.

const val NOT_SENT = "Not sent. Your question is kept here."

internal fun sameDay(a: Long, b: Long) = daysFrom(a, b) == 0L

// "Today 08:30", "Yesterday 14:00", "Tue, 22 Dec 14:00".
fun dayLine(at: Long, now: Long): String {
    val day = when (daysFrom(at, now)) {
        0L -> "Today"
        -1L -> "Yesterday"
        else -> weekdayDate(at)
    }
    return "$day ${clock(at)}"
}

// Why a question failed, as Mordin wrote it, and when a usage limit ends while it lasts.
internal fun failure(row: Row, now: Long, unsaid: String = "Mordin could not answer this."): String {
    val why = row.str("error") ?: unsaid
    val until = row.long("until")?.takeIf { it > now } ?: return why
    val at = whenText(until, now, withTime = true, clockOnly = true)
    val day = if (daysFrom(until, now) in 2 until DAYS_PER_WEEK) "on " else ""
    return "$why It ends ${if (sameDay(until, now)) "at " else day}$at."
}

// "Tomorrow 10:00 · Personal".
fun taskLine(task: Row, now: Long) =
    listOfNotNull(task.at?.let { dueLabel(it, now) }, profileLabel(task.profile)).joinToString(" · ")

// A row under an answer and what a tap on it opens.
data class SourceRow(val icon: String, val title: String, val line: String?, val opens: Opens)

sealed interface Opens {
    data class Task(val row: Row) : Opens

    data class Meeting(val row: Row) : Opens

    data class Page(val row: Row) : Opens

    data class Link(val url: String) : Opens

    data object Finance : Opens
}

// What an answer rests on. One whose row is gone, or whose link is not a web address, is left out.
fun sourceRows(question: Row, st: CodexState, now: Long): List<SourceRow> = sourcesOf(question).mapNotNull { s ->
    when (s.type) {
        "link" -> safeHref(s.url)?.let { SourceRow("link-external", s.title.ifBlank { it }, host(it), Opens.Link(it)) }
        "finance" -> SourceRow("graph-line", "Finance", null, Opens.Finance)
        else -> syncedSource(s, question.profile, st, now)
    }
}

private fun syncedSource(s: Source, profile: String, st: CodexState, now: Long): SourceRow? {
    fun find(rows: List<Row>) = rows.firstOrNull { !it.deleted && it.profile == profile && it.id == s.id }
    return when (s.type) {
        "task" -> find(st.items)?.let { SourceRow("checklist", shownTitle(it), taskLine(it, now), Opens.Task(it)) }
        "meeting" -> find(st.meetings)?.let { m ->
            SourceRow("calendar", meetingTitle(m), m.startsAt?.let { meetingWhen(it, now) }, Opens.Meeting(m))
        }
        "page" -> find(st.pages)?.let { SourceRow("book", pageTitle(it), "Library", Opens.Page(it)) }
        else -> null
    }
}

private fun host(url: String) = runCatching { URI(url).host }.getOrNull()?.removePrefix("www.")
