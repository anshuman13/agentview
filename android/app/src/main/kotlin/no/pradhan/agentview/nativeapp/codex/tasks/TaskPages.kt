package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.isFinished
import no.pradhan.agentview.nativeapp.codex.overview.asked
import no.pradhan.agentview.nativeapp.codex.overview.dueAt
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.codex.search.taskSearchRows
import no.pradhan.agentview.nativeapp.codex.shownTitle

// What each page of Tasks shows, from the synced tasks: its parts, how many rows each has and their order. What a row
// says is in TaskLine.kt. The desktop has the same in hub/tasks/pages.rs; both run shared/fixtures/tasks-page.json.

// How many of today the first page has, and how many come next.
private const val FIRST = 5
private const val NEXT = 3

// Late tasks leave room for the day itself.
private const val LATE_FIRST = 2

// How many tasks of a day the week shows, and the page This week.
const val WEEK_ROWS = 2
const val DAY_ROWS = 5

// How many of what comes later All tasks shows.
private const val LATER_ROWS = 3

// The tasks without a date: how many show at first, and with each tap on Show more.
private const val UNDATED = 5
private const val MORE = 20

// How many of those that wait for your answer show at first.
private const val OLD_ROWS = 8

const val NO_TASKS = "No tasks yet. Write the first one, or let Mordin find them in your mail and meetings."

// What All tasks shows. profile is the account of its tasks, null for both.
enum class Show(val label: String, val profile: String? = null) {
    Open("Open"),
    People("From people"),
    Waiting("Waiting on others"),
    NoDate("No date"),
    Finished("Finished"),
    Work("Work", WORK),
    Personal("Personal", PERSONAL)
}

sealed interface TaskView {
    data object First : TaskView

    // All of today, which is Home's page.
    data object Today : TaskView
    data object Week : TaskView

    // at is the start of the day.
    data class Day(val at: Long) : TaskView
    data class All(val show: Show = Show.Open) : TaskView
    data object ThisWeek : TaskView
    data object Later : TaskView

    // The tasks that wait for your answer, the oldest ones, or those of one month by its start.
    data class Old(val month: Long? = null) : TaskView

    // The next rows of the same part.
    data object More : TaskView
}

// What the end of a part's rows says: only a time where all are of one day, the day too, since when it has no date,
// when a person asked, the day it was first due, or nothing where the line says who has it. In all but First a late
// task says how late it is.
enum class End { Time, Day, Since, Asked, Waits, First }

data class Lead(val label: String, val to: TaskView)

data class TaskPart(val label: String, val rows: List<Row>, val end: End, val leads: Lead? = null)

data class TaskPageOf(
    val note: String? = null,
    val parts: List<TaskPart> = emptyList(),
    val folds: List<Lead> = emptyList(),
    // What is asked about tasks that kept sliding.
    val asks: OldAsk? = null
)

private fun isOpen(r: Row) = r.status == "open" && r.source != "calendar"

fun dueOf(r: Row): Long? = r.at?.let(::dueAt)

// Tasks without a time: what people ask first, then as they were ranked, then the oldest edit.
val untimedOrder: Comparator<Row> =
    compareBy<Row>({ !asked(it) }, { it.rank ?: RANK_LAST }, { it.updatedAt }, { it.key })

private const val RANK_LAST = 1_000_000_000_000_000L

private class Dated(val row: Row, val at: Long)

// The open tasks with a date: the late ones by when they were due, then day by day, those with a time first.
private fun dated(rows: List<Row>, now: Long): List<Dated> {
    val start = dayStart(now)
    val timed = { t: Dated -> t.at < start || hasTime(t.at) }
    return rows.mapNotNull { r -> dueOf(r)?.let { Dated(r, it) } }.sortedWith(
        compareBy<Dated>(
            { if (it.at < start) 0L else dayStart(it.at) },
            { !timed(it) },
            { if (timed(it)) it.at else 0L }
        ).thenBy(untimedOrder) { it.row }
    )
}

private fun List<Dated>.rows() = map { it.row }

// The first rows of a part, and the line that leads to the rest when there is more.
private fun TaskPart.cut(room: Int, leads: Lead) =
    if (rows.size > room) copy(rows = rows.take(room), leads = leads) else this

private fun shown(vararg parts: TaskPart) = parts.filter { it.rows.isNotEmpty() }

// When a task was written: its first change. Unknown for one from before the source kept its time.
fun madeOf(r: Row): Long? =
    if ("source" in r.times) r.times.filterKeys { '@' !in it }.values.min() else null

private val WAITS = Regex("^waiting\\s+(?:on|for)\\s", RegexOption.IGNORE_CASE)

// Someone else does it.
fun waitsOnOther(r: Row) = !r.str("assignee").isNullOrBlank()

private fun waits(r: Row) = waitsOnOther(r) || (r.at == null && WAITS.containsMatchIn(shownTitle(r)))

fun waitsSince(r: Row): Long? = if (waitsOnOther(r)) r.times["assignee"] else madeOf(r)

// What a person asked for, or a source found and you have not confirmed.
fun fromPeople(r: Row) =
    (r.status == "suggested" && !waitsForAnswer(r)) ||
        (r.status == "open" && r.at == null && asked(r) && !waits(r))

// The next seven days from today, each with its first tasks. What is late is on today.
fun weekParts(rows: List<Row>, cap: Int, now: Long): List<TaskPart> {
    val all = dated(rows, now)
    return (0L until DAYS_PER_WEEK).map { i ->
        val from = dayPlus(now, i)
        val to = dayPlus(now, i + 1)
        val on = all.filter { it.at < to && (i == 0L || it.at >= from) }
        val name = dayName(from, now)
        val word = if (i <= 1) name.lowercase() else name
        val leads = Lead("All of $word", if (i == 0L) TaskView.Today else TaskView.Day(from))
        TaskPart(name, on.rows(), End.Time).cut(cap, leads)
    }
}

private fun firstPage(items: List<Row>, rows: List<Row>, now: Long): TaskPageOf {
    if (items.none { isLive(it) || isFinished(it) }) return TaskPageOf(NO_TASKS)
    val all = dated(rows, now)
    val end = dayEnd(now)
    val (late, today) = all.filter { it.at < end }.partition { it.at < dayStart(now) }
    val ofToday = minOf(today.size, FIRST - minOf(late.size, LATE_FIRST))
    val ofLate = minOf(late.size, FIRST - ofToday)
    val more = late.size + today.size > ofLate + ofToday
    return TaskPageOf(
        "Nothing is due today.".takeIf { late.isEmpty() && today.isEmpty() },
        shown(
            TaskPart("Late", late.take(ofLate).rows(), End.Time),
            TaskPart("Today", today.take(ofToday).rows(), End.Time),
            TaskPart("Coming up", all.filter { it.at >= end }.take(NEXT).rows(), End.Day)
        ),
        listOfNotNull(
            Lead("All of today", TaskView.Today).takeIf { more },
            Lead("The week", TaskView.Week),
            Lead("All tasks", TaskView.All())
        ),
        oldAsk(items, null)
    )
}

private fun allOpen(items: List<Row>, rows: List<Row>, now: Long): TaskPageOf {
    val end = dayPlus(now, DAYS_PER_WEEK.toLong())
    val (week, later) = dated(rows, now).partition { it.at < end }
    val parts = shown(
        TaskPart("This week", week.rows(), End.Day).cut(DAY_ROWS, Lead("All of this week", TaskView.ThisWeek)),
        TaskPart("Later", later.rows(), End.Day).cut(LATER_ROWS, Lead("All that comes later", TaskView.Later))
    )
    val folds = listOf(Show.NoDate, Show.Finished).map { Lead(it.label, TaskView.All(it)) }
    return TaskPageOf("No task has a date.".takeIf { parts.isEmpty() }, parts, folds, oldAsk(items, null))
}

// The rows under the month of their time, in the order they come in.
private fun byMonth(rows: List<Row>, now: Long, at: (Row) -> Long) =
    rows.groupBy { dayIn(at(it), now, "MMMM") }.map { (month, list) -> TaskPart(month, list, End.Day) }

private fun listed(rows: List<Row>, end: End, none: String) =
    if (rows.isEmpty()) TaskPageOf(none) else TaskPageOf(parts = listOf(TaskPart("", rows, end)))

private fun months(parts: List<TaskPart>, none: String) = TaskPageOf(none.takeIf { parts.isEmpty() }, parts)

private fun undated(rows: List<Row>, more: Int): TaskPageOf {
    val bare = rows.filter { it.at == null && !asked(it) && !waits(it) }
        .sortedWith(compareBy({ madeOf(it) ?: Long.MAX_VALUE }, { it.key }))
    val page = listed(bare, End.Since, "Every task has a date.")
    return page.copy(parts = page.parts.map { it.cut(UNDATED + more * MORE, Lead("Show more", TaskView.More)) })
}

private fun finishedPage(items: List<Row>, more: Int, now: Long): TaskPageOf {
    val done = items.filter(::isFinished).sortedWith(compareBy({ -it.statusTime }, { it.key }))
    val all = byMonth(done, now) { it.statusTime }
    val next = all.getOrNull(more + 1) ?: return months(all, "Nothing is finished yet.")
    val leads = Lead("${next.label} and before", TaskView.More)
    return TaskPageOf(parts = all.take(more) + all[more].copy(leads = leads))
}

private fun allTasks(items: List<Row>, rows: List<Row>, show: Show, more: Int, now: Long) = when (show) {
    Show.Open, Show.Work, Show.Personal -> allOpen(items, rows, now)
    Show.People -> listed(
        items.filter(::fromPeople).sortedWith(compareBy({ -(madeOf(it) ?: it.updatedAt) }, { it.key })),
        End.Asked,
        "Nobody asks for anything."
    )
    Show.Waiting -> listed(
        rows.filter(::waits).sortedWith(compareBy({ waitsSince(it) ?: Long.MAX_VALUE }, { it.key })),
        End.Waits,
        "You wait for nobody."
    )
    Show.NoDate -> undated(rows, more)
    Show.Finished -> finishedPage(items, more, now)
}

// Those that wait for your answer: the first few and the line to the rest, which are read a month at a time.
private fun oldPage(items: List<Row>, month: Long?, now: Long): TaskPageOf {
    val rows = oldTasks(items, null)
    val months = rows.groupBy { monthStart(slidSince(it)) }
    if (month == null || rows.isEmpty()) {
        val rest = Lead("${rows.size - OLD_ROWS} more", TaskView.Old(months.keys.firstOrNull()))
        return TaskPageOf(parts = listOf(TaskPart("", rows, End.First).cut(OLD_ROWS, rest)))
    }
    // The last one of the month may have its answer now.
    val shown = month.takeIf { it in months } ?: months.keys.first()
    return TaskPageOf(
        parts = listOf(TaskPart(oldMonth(shown, now), months.getValue(shown), End.First)),
        folds = (months.keys - shown).map { Lead(oldMonth(it, now), TaskView.Old(it)) }
    )
}

// How many tasks today has, with those that are late.
fun countToday(items: List<Row>, profile: String?, now: Long) =
    ours(items, profile, TaskView.First).count { r -> isOpen(r) && dueOf(r)?.let { it < dayEnd(now) } == true }

private fun ours(items: List<Row>, profile: String?, view: TaskView): List<Row> {
    val whose = (view as? TaskView.All)?.show?.profile ?: profile
    return items.filter { !it.deleted && matchesProfile(whose, it) }
}

// profile is what the whole app shows; more is how often the last line of the page was tapped for more.
fun taskPage(items: List<Row>, profile: String?, view: TaskView, now: Long, more: Int = 0): TaskPageOf {
    val all = ours(items, profile, view)
    val rows = all.filter(::isOpen)
    return when (view) {
        TaskView.First -> firstPage(all, rows, now)
        TaskView.Week, TaskView.ThisWeek -> {
            val days = weekParts(rows, if (view == TaskView.Week) WEEK_ROWS else DAY_ROWS, now)
            months(days.filter { it.rows.isNotEmpty() }, "Nothing is due this week.")
        }
        is TaskView.Day -> {
            val on = dated(rows, now).filter { it.at >= view.at && it.at < dayEnd(view.at) }
            listed(on.rows(), End.Time, "Nothing on this day.")
        }
        TaskView.Later -> {
            val later = dated(rows, now).filter { it.at >= dayPlus(now, DAYS_PER_WEEK.toLong()) }
            months(byMonth(later.rows(), now) { dueOf(it) ?: 0L }, "Nothing comes later.")
        }
        is TaskView.All -> allTasks(all, rows, view.show, more, now)
        is TaskView.Old -> oldPage(all, view.month, now)
        TaskView.Today, TaskView.More -> TaskPageOf()
    }
}

// What a search on All tasks finds: the open tasks, then the finished ones.
fun foundTasks(items: List<Row>, profile: String?, show: Show, query: String, now: Long): TaskPageOf {
    // Open is where the search starts, so it leaves nothing out.
    val among = if (show == Show.Open || show.profile != null) {
        null
    } else {
        val all = taskPage(items, profile, TaskView.All(show), now, items.size)
        all.parts.flatMap { it.rows }.mapTo(HashSet()) { it.key }
    }
    val hits = taskSearchRows(items, show.profile ?: profile, query, now).filter { among == null || it.key in among }
    val (done, left) = hits.partition(::isClosed)
    val parts = shown(TaskPart("", left, End.Day), TaskPart("Finished", done, End.Day))
    return TaskPageOf("No task matches.".takeIf { parts.isEmpty() }, parts)
}
