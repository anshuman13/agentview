package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.closedByCodex
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.overview.askWho
import no.pradhan.agentview.nativeapp.codex.overview.asked
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.codex.overview.lateFor
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.taskMetaParts
import no.pradhan.agentview.nativeapp.ui.RingState

// What a task's row says: its title, the one muted line under it and the short text at its end.

// Open, or not confirmed yet: a task you can still act on.
fun isLive(row: Row) = row.status == "open" || row.status == "suggested"

fun isClosed(row: Row) = row.status == "done" || row.status == "dismissed"

fun taskTitle(row: Row) = withoutEstimate(shownTitle(row))

fun taskRing(row: Row) = when {
    isClosed(row) -> RingState.Done
    fromPeople(row) -> RingState.NeedsYou
    else -> RingState.Task
}

// Today, Tomorrow, the weekday, and from a week on the date.
fun dayName(at: Long, now: Long): String = when (daysFrom(at, now)) {
    0L -> "Today"
    1L -> "Tomorrow"
    in 2 until DAYS_PER_WEEK -> dayIn(at, at, "EEEE")
    else -> dayIn(at, now)
}

// Today, Yesterday, or the date.
private fun pastDay(at: Long, now: Long) = when (daysFrom(at, now)) {
    0L -> "Today"
    -1L -> "Yesterday"
    else -> dayIn(at, now)
}

// Since when somebody else has it, in the middle of a line.
private fun sinceWords(at: Long, now: Long) = when (-daysFrom(at, now)) {
    0L -> "today"
    1L -> "yesterday"
    in 2 until DAYS_PER_WEEK -> dayIn(at, at, "EEEE")
    else -> longDate(at, now)
}

private fun waitLine(row: Row, now: Long): String {
    val since = waitsSince(row)?.let { "since ${sinceWords(it, now)}" }
    return listOfNotNull(row.str("assignee")?.trim()?.ifEmpty { null }, since).joinToString(", ")
        .replaceFirstChar { it.uppercase() }
}

// One thing about the task, the first that is there. titles gives a meeting's title for its profile:id.
fun taskLine(row: Row, end: End, now: Long, titles: (String) -> String?): String {
    val steps = checkItems(row.text)
    val parts = taskMetaParts(row, titles)
    val first = firstDue(row)
    return when {
        isClosed(row) -> closedByCodex(row.tags, row.text)?.label.orEmpty()
        end == End.Waits -> waitLine(row, now)
        end == End.First -> ""
        first != null -> "First due ${longDate(first, now)}"
        asked(row) -> askWho(row) + if (replyDrafts(row).isEmpty()) "" else ", the answer is ready to send"
        steps.isNotEmpty() -> "${steps.count { it.done }} of ${steps.size} steps"
        isRepeat(row.text) -> repeatWords(row.text.orEmpty())
        parts.origin.isNotEmpty() -> parts.origin
        else -> parts.preview
    }
}

// "2 days" for a task whose day has passed.
fun taskLate(row: Row, now: Long): String? =
    row.at?.takeIf { row.status == "open" && daysFrom(it, now) < 0 }?.let { lateFor(it, now) }

private fun dayAndTime(at: Long, now: Long): String {
    val name = dayName(at, now)
    val days = daysFrom(at, now)
    return when {
        !hasTime(at) || days >= DAYS_PER_WEEK -> name
        days == 0L -> clock(at)
        else -> "$name ${clock(at)}"
    }
}

fun taskEnd(row: Row, end: End, now: Long): String? = when {
    isClosed(row) -> pastDay(row.statusTime, now)
    row.status == "note" -> "Note"
    end == End.First -> oldDate(slidSince(row), now)
    else -> taskLate(row, now) ?: whenOf(row, end, now)
}

private fun whenOf(row: Row, end: End, now: Long): String? {
    val due = dueOf(row)
    return when (end) {
        End.Time -> due?.takeIf(::hasTime)?.let(::clock)
        End.Day -> due?.let { dayAndTime(it, now) }
        End.Since -> madeOf(row)?.let { "Since ${dayIn(it, now)}" }
        End.Asked -> madeOf(row)?.let { pastDay(it, now) }
        End.Waits, End.First -> null
    }
}
