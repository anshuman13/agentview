package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.ui.GROUP_ROWS

private const val FEW_ROWS = 2

// The groups of the Tasks page from top to bottom, with how many rows each shows before it is opened. key is what a
// link to the group names.
enum class TaskGroup(val key: String, val title: String, val limit: Int = GROUP_ROWS) {
    Earlier("overdue", "From earlier days", FEW_ROWS),
    Today("today", "Today"),
    People("people", "From people", FEW_ROWS),
    Upcoming("upcoming", "Coming up"),
    NoDate("nodate", "No date"),
    Waiting("waiting", "Waiting on others")
}

// When a task is up: its due time, else the time an ask was put off to.
fun upAt(r: Row, now: Long): Long? = r.at ?: r.snoozedUntil?.takeIf { it > now }

// What a person asked for, or a source found and you have not confirmed.
fun fromPeople(r: Row) = r.status == "suggested" || (isAsk(r) && !waitsOnOther(r))

// Someone else does it: the thread leaves it out and Tasks has it under Waiting on others.
fun waitsOnOther(r: Row) = !r.str("assignee").isNullOrBlank()

// The one group an open or unconfirmed task is in; null for every other row.
fun groupOf(r: Row, now: Long): TaskGroup? = when {
    r.deleted -> null
    r.status == "suggested" -> TaskGroup.People
    r.status != "open" || r.source == "calendar" -> null
    waitsOnOther(r) -> TaskGroup.Waiting
    isAsk(r) && upAt(r, now) == null -> TaskGroup.People
    else -> when (taskDay(upAt(r, now), now)) {
        "nodate" -> TaskGroup.NoDate
        "overdue" -> TaskGroup.Earlier
        "today" -> TaskGroup.Today
        else -> TaskGroup.Upcoming
    }
}

private fun ordered(group: TaskGroup, rows: List<Row>, now: Long): List<Row> = when (group) {
    TaskGroup.Today -> ranked(rows).sortedBy(::partOf)
    TaskGroup.NoDate -> ranked(rows)
    TaskGroup.People -> rows.sortedByDescending { it.madeAt }
    TaskGroup.Waiting -> rows.sortedWith(byDue)
    TaskGroup.Earlier, TaskGroup.Upcoming ->
        rows.sortedWith(compareBy<Row> { upAt(it, now) }.thenBy { it.updatedAt })
}

fun taskGroups(items: List<Row>, profile: String?, now: Long): Map<TaskGroup, List<Row>> {
    val found = items.filter { matchesProfile(profile, it) }.groupBy { groupOf(it, now) }
    return TaskGroup.entries.mapNotNull { g -> found[g]?.let { g to ordered(g, it, now) } }.toMap()
}
