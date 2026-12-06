package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayHeading
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.isAutoDone
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overdue
import no.pradhan.agentview.nativeapp.codex.overview.PlainRow
import no.pradhan.agentview.nativeapp.codex.wasUnassigned
import no.pradhan.agentview.nativeapp.codex.weekday
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.net.KeyValue

// web/src/hub/data/engine.ts split, Codex.tsx day groups and the item helpers around them.
class Split(
    val overdue: List<Row>,
    val today: List<Row>,
    val later: List<Row>,
    val review: List<Row>,
    val notes: List<Row>,
    val doneToday: List<Row>,
) {
    val asks get() = review
}

// shared/tasks/taskOrigin.ts: the meeting's title when the meeting is known, "Slack · <person>" for a Slack task,
// where the person is people up to the first " · "; otherwise "".
fun taskOrigin(meeting: String?, source: String?, people: String?, meetingTitle: (String) -> String?): String {
    if (meeting != null) meetingTitle(meeting)?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    val person = if (source == "slack") (people ?: "").split(" · ")[0].trim() else ""
    return if (person.isNotEmpty()) "Slack · $person" else ""
}

// Live meeting titles by profile:id (web meetingTitles in codex/tasks/taskMeta.ts).
fun meetingTitles(meetings: List<Row>): (String) -> String? {
    val byKey = liveRows(meetings).associate { it.key to meetingTitle(it) }
    return { byKey[it] }
}

// web allClearText in tasks/time.tsx: the Tasks empty state names the first meeting that starts after now.
fun allClearText(meetings: List<Row>, now: Long): String {
    val next = meetings.filter { (it.startsAt ?: 0) > now }.minByOrNull { it.startsAt!! } ?: return "All clear"
    return "All clear. Next: ${whenText(next.startsAt!!, now, clockOnly = true)} ${meetingTitle(next)}"
}

fun matchesProfile(profile: String?, r: Row) = profile == null || r.profile == profile

// An Overview with no open task shows only its New task pill, no + FAB.
fun hasOpenTasks(items: List<Row>, profile: String?) = items.any {
    !it.deleted && it.status == "open" && it.source != "calendar" && matchesProfile(profile, it)
}

fun split(items: List<Row>, profile: String?, now: Long): Split {
    val today = dayStart(now)
    val open = ArrayList<Row>()
    val review = ArrayList<Row>()
    val notes = ArrayList<Row>()
    val done = ArrayList<Row>()
    for (r in items) {
        if (r.deleted || !matchesProfile(profile, r)) continue
        when (r.status) {
            "open" -> if (r.source != "calendar") open.add(r)
            "suggested" -> review.add(r)
            "note" -> notes.add(r)
            "done" -> if (r.statusTime >= today) done.add(r)
            "dismissed" ->
                if (isAutoDone(r.str("tags")) && !wasUnassigned(r.str("tags")) && r.statusTime >= today) done.add(r)
        }
    }
    open.sortWith(compareBy<Row> { it.at ?: 0L }.thenBy { it.updatedAt })
    return Split(
        overdue = open.filter { it.at != null && it.at!! < today },
        today = open.filter { it.at == null || (it.at!! >= today && it.at!! <= now) },
        later = open.filter { (it.at ?: 0L) > now },
        review = review.sortedByDescending { it.statusTime },
        notes = notes.sortedByDescending { it.updatedAt },
        doneToday = done.sortedByDescending { it.statusTime },
    )
}

class Day(val key: String, val label: String, val day: Long?, val rows: List<Row>)

const val UPCOMING_DAYS = 7
private const val RANK_LAST = 1_000_000_000_000_000L
private const val AFTERNOON_END = 17
private const val EVENING_PART = 3

// Rows keep the order they were dragged into; the rest follow by due time.
fun ranked(rows: List<Row>) = rows.sortedWith(
    compareBy<Row> {
        it.rank ?: RANK_LAST
    }.thenBy { it.at ?: 0L }
)

// A day's tasks sort by part of the day; tasks without a time come first.
fun partOf(r: Row): Int {
    val at = r.at ?: return 0
    val h = hourOf(at)
    return if (h < NOON) 1 else if (h < AFTERNOON_END) 2 else EVENING_PART
}

fun dueToday(s: Split, now: Long) = s.today + s.later.filter { it.at!! < dayEnd(now) }

// shared/tasks/taskDays.ts: "nodate" without a due, "overdue" before today, "today", the day start for the next 7 days,
// then "later".
fun taskDay(at: Long?, now: Long): String = when {
    at == null -> "nodate"
    at < dayStart(now) -> "overdue"
    at < dayEnd(now) -> "today"
    at >= dayPlus(now, (UPCOMING_DAYS + 1).toLong()) -> "later"
    else -> dayStart(at).toString()
}

data class BoardColumn(val day: Long, val tasks: List<String>, val meetings: List<String>)
data class WeekBoard(val columns: List<BoardColumn>, val later: Int, val nodate: Int)

private val byRank = compareBy<PlainRow> { it.rank ?: RANK_LAST }.thenBy { it.at ?: 0L }

// shared/tasks/taskDays.ts weekBoard: today then the next 6 days, overdue open tasks first in Today, each day's open
// tasks in rank order, meetings in start order.
fun weekBoard(tasks: List<PlainRow>, meetings: List<PlainRow>, now: Long): WeekBoard {
    val days = (0L until DAYS_PER_WEEK.toLong()).map { dayPlus(now, it) }
    val late = mutableListOf<PlainRow>()
    val due = days.map { mutableListOf<PlainRow>() }
    var later = 0
    var nodate = 0
    for (r in tasks) {
        if ((r.status ?: "open") != "open") continue
        when (val d = taskDay(r.at, now)) {
            "overdue" -> late += r
            "later" -> later++
            "nodate" -> nodate++
            "today" -> due[0] += r
            else -> due.getOrNull(days.indexOf(d.toLong()))?.add(r)
        }
    }
    val met = days.map { mutableListOf<PlainRow>() }
    for (r in meetings) {
        val at = r.at ?: continue
        if (at >= days[0]) met.getOrNull(days.indexOf(dayStart(at)))?.add(r)
    }
    val columns = days.mapIndexed { i, d ->
        BoardColumn(
            d,
            ((if (i == 0) late.sortedWith(byRank) else emptyList()) + due[i].sortedWith(byRank)).map {
                it.key
            },
            met[i].sortedBy { it.at }.map { it.key }
        )
    }
    return WeekBoard(columns, later, nodate)
}

data class WeekCell(val day: Long, val tasks: Int, val meetings: Int)

data class BoardDay(val cell: WeekCell, val tasks: List<Row>, val meetings: List<Row>)
data class BoardRows(val days: List<BoardDay>, val later: Int, val nodate: Int)

// The Tasks board: weekBoard's columns with their rows, overdue tasks at the top of Today.
fun boardRows(s: Split, meetings: List<Row>, now: Long): BoardRows {
    val tasks = s.overdue + s.today + s.later
    val taskBy = tasks.associateBy { it.key }
    val meetingBy = meetings.associateBy { it.key }
    val b = weekBoard(
        tasks.map {
            PlainRow(it.key, it.at, status = it.status, rank = it.rank)
        },
        meetings.map { PlainRow(it.key, it.startsAt) },
        now
    )
    val days = b.columns.map { c ->
        BoardDay(
            WeekCell(c.day, c.tasks.size, c.meetings.size),
            c.tasks.mapNotNull(taskBy::get),
            c.meetings.mapNotNull(meetingBy::get)
        )
    }
    return BoardRows(days, b.later, b.nodate)
}

const val TASKS_LAYOUT = "tasks_layout"

// Tasks shows the list unless the board was picked on this device.
fun tasksBoard(kv: KeyValue) = kv.get(TASKS_LAYOUT) == "board"

fun setTasksBoard(kv: KeyValue, board: Boolean) = kv.put(TASKS_LAYOUT, if (board) "board" else "list")

const val TASKS_WEEK = "tasks_week"

// The week strip above the list is off until Week is picked in the Tasks More menu on this device.
fun tasksWeek(kv: KeyValue) = kv.get(TASKS_WEEK) == "on"

fun setTasksWeek(kv: KeyValue, on: Boolean) = kv.put(TASKS_WEEK, if (on) "on" else "off")

// shared/tasks/taskDays.ts weekStrip: the board's columns as counts, overdue left out.
fun weekStrip(tasks: List<PlainRow>, meetings: List<PlainRow>, now: Long): List<WeekCell> =
    weekBoard(
        tasks.filter {
            taskDay(it.at, now) != "overdue"
        },
        meetings,
        now
    ).columns.map { WeekCell(it.day, it.tasks.size, it.meetings.size) }

// web stripTarget: the shown group a week strip tap scrolls to, the day's own, else the next one after it, ending at No
// date.
fun stripTarget(days: List<Day>, day: Long): String? = days.firstOrNull {
    it.rows.isNotEmpty() && (it.day ?: Long.MAX_VALUE) >= day
}?.key

fun stripWeekday(c: WeekCell, i: Int) = if (i == 0) "Today" else weekday(c.day)

fun stripHint(n: Int) = "Tap a day to move $n"

// Today holds what is due before midnight, then one group per source for undated tasks the hub added from a thread
// (newest first), later tasks by day, then Later, then No date for the other undated tasks (web dayGroups).
fun taskDays(s: Split, now: Long): List<Day> {
    val groups = linkedMapOf<String, Pair<Pair<String, Long?>, ArrayList<Row>>>()
    groups["today"] = ("Today" to dayStart(now)) to ArrayList()
    val nodate = ArrayList<Row>()
    val sources = linkedMapOf<String, ArrayList<Row>>()
    for (r in s.today + s.later) {
        val g = taskDay(r.at, now)
        val source = r.groupName?.trim()?.ifEmpty { null }
        if (g == "nodate") {
            if (source != null) sources.getOrPut(source) { ArrayList() }.add(r) else nodate.add(r)
            continue
        }
        val key = if (g == "today" || g == "overdue") "today" else g
        groups.getOrPut(key) {
            val later = g == "later"
            ((if (later) "Later" else dayHeading(r.at!!, now)) to (if (later) null else g.toLong())) to ArrayList()
        }.second.add(r)
    }
    val days = groups.map { (key, g) ->
        val rows = if (g.first.second == null) ranked(g.second) else ranked(g.second).sortedBy(::partOf)
        Day(key, g.first.first, g.first.second, rows)
    }.sortedBy { it.day ?: Long.MAX_VALUE }
    val bySource = groupOrder(sources.keys.toList()).map { name ->
        Day("src:$name", name, null, sources.getValue(name).sortedByDescending { it.statusTime })
    }
    return days.take(1) + bySource + days.drop(1) + Day("nodate", "No date", null, ranked(nodate))
}

fun tagList(tags: String?) = (tags ?: "").split(Regex("\\s+")).filter { it.isNotEmpty() }

private val TAG_RE = Regex("(^|\\s)#([\\p{L}\\d_-]+)")

// "#home call mum #errands" is the title "call mum" with the tags home and errands.
fun takeTags(typed: String): Pair<String, List<String>> =
    typed.replace(TAG_RE, "").replace(Regex("\\s+"), " ").trim() to TAG_RE.findAll(typed).map {
        it.groupValues[2].lowercase()
    }.toList()

// Due time, undated last, then rank.
val byDue = compareBy<Row> { it.at ?: Long.MAX_VALUE }.thenBy { it.rank ?: RANK_LAST }

fun tagTasks(items: List<Row>, tag: String): List<Row> {
    val t = tag.lowercase()
    return items.filter {
        it.status == "open" && !it.deleted && tagList(it.tags).any { x -> x.lowercase() == t }
    }.sortedWith(byDue)
}

fun allTags(items: List<Row>, profile: String?) = items.filter {
    !it.deleted && it.status == "open" && matchesProfile(profile, it)
}
    .flatMap {
        tagList(it.tags).map(String::lowercase)
    }.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }.map { it.key }

fun isRepeat(text: String?) = text != null && Regex("^\\s*Repeats:").containsMatchIn(text)

fun firstLine(text: String?) = text?.lineSequence()?.firstOrNull { it.isNotBlank() }?.trim() ?: ""
