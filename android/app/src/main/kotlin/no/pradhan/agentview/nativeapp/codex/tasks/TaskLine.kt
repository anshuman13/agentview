package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.closedMeta
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.overview.askPerson
import no.pradhan.agentview.nativeapp.codex.overview.askPlace
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.overview.joined
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.taskMetaParts
import no.pradhan.agentview.nativeapp.codex.weekday
import no.pradhan.agentview.nativeapp.sessions.rowAge
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.plural

// What the one muted line and the short time of a task's row say.

// Open, or not confirmed yet: a task you can still act on.
fun isLive(row: Row) = row.status == "open" || row.status == "suggested"

fun isClosed(row: Row) = row.status == "done" || row.status == "dismissed"

fun taskTitle(row: Row) = withoutEstimate(shownTitle(row))

fun taskRing(row: Row) = when {
    isClosed(row) -> RingState.Done
    fromPeople(row) -> RingState.NeedsYou
    else -> RingState.Task
}

// "6 days late", counted in days: a time that passed today is not late.
fun lateText(row: Row, now: Long): String? {
    val days = row.at?.takeIf { isLive(row) }?.let { -daysFrom(it, now) } ?: 0L
    return if (days > 0) "${plural(days.toInt(), "day")} late" else null
}

// Who asked, or where they did when the title names them.
private fun askText(row: Row): String {
    val named = namesPerson(taskTitle(row), askPerson(row))
    val from = if (named) joined(channelOf(row).label, askPlace(row)) else askPerson(row)
    return joined(from, if (replyDrafts(row).isEmpty()) null else "reply is drafted")
}

// One thing about the task, the first that is there. titles gives a meeting's title for its profile:id.
fun taskDetail(row: Row, titles: (String) -> String?, showProfile: Boolean): String {
    val steps = checkItems(row.text)
    val parts = taskMetaParts(row, titles)
    return when {
        closedMeta(row) != null -> closedMeta(row)?.text.orEmpty()
        isAsk(row) -> askText(row)
        steps.isNotEmpty() -> "${steps.count { it.done }} of ${steps.size} steps done"
        isRepeat(row.text) -> repeatWords(row.text.orEmpty())
        parts.origin.isNotEmpty() -> parts.origin
        showProfile && row.profile == PERSONAL -> "Personal"
        else -> parts.preview
    }
}

private fun dayText(at: Long, now: Long): String {
    val days = daysFrom(at, now)
    return when {
        days == 1L -> "Tomorrow"
        days < DAYS_PER_WEEK -> weekday(at)
        else -> dayLabel(at)
    }
}

// The time at the end of the row: the clock today and under a day's own heading, the day after that, the age of what
// a person asked, and nothing when the line already says how late it is.
fun taskTime(row: Row, now: Long, inDay: Boolean = false): String? {
    val at = upAt(row, now)
    return when {
        !isLive(row) -> null
        at == null -> if (fromPeople(row)) rowAge(row.madeAt, now) else null
        daysFrom(at, now) < 0 -> null
        inDay || daysFrom(at, now) == 0L -> if (hasTime(at)) clock(at) else null
        else -> dayText(at, now)
    }
}
