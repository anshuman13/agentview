package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.Spot
import no.pradhan.agentview.nativeapp.codex.search.Query
import no.pradhan.agentview.nativeapp.codex.search.attends
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.thread.decisionsOf
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

// The rules of All meetings, Decisions and the page of a series: what was held, one filter, the months and what a
// search found. Checked by shared/fixtures/meeting-find.json, which the desktop's meetings/find.rs runs too.

// How many months show before the fold.
const val MONTHS = 2

// The lines of the Decisions page, and how long and how many meetings without a summary stand among them.
private const val LATEST = 5
private const val WAIT_DAYS = 3
private const val WAITING = 2

// What a series page has of what is still to do and of what was decided.
const val SERIES_ROWS = 3

// More people than this are counted.
private const val NAMES = 4
private const val YEAR_MONTHS = 12

private fun localDate(t: Long): LocalDate = Instant.ofEpochMilli(t).atZone(codexZone).toLocalDate()

private fun midnight(d: LocalDate): Long = d.atStartOfDay(codexZone).toInstant().toEpochMilli()

// A day written with form, and its year when it is a year or more away, so that no two months look alike.
private fun dated(day: LocalDate, now: Long, form: String): String {
    val away = abs(ChronoUnit.MONTHS.between(YearMonth.from(day), YearMonth.from(localDate(now))))
    val pattern = if (away >= YEAR_MONTHS) "$form yyyy" else form
    return DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(day)
}

// "January", or "January 2025".
private fun monthName(at: Long, now: Long) = dated(localDate(at), now, "MMMM")

// "13 Jan".
fun shortDay(at: Long, now: Long) = dated(localDate(at), now, "d MMM")

// "13 January".
fun longDay(day: LocalDate, now: Long) = dated(day, now, "d MMMM")

fun longDay(at: Long, now: Long) = longDay(localDate(at), now)

// The one choice of the filter. code is how a page keeps it.
sealed class HeldFilter(val code: String, private val name: String) {
    data object All : HeldFilter("all", "All")
    data object Approve : HeldFilter("approve", "Tasks to approve")
    data object NoSummary : HeldFilter("nosummary", "Without a summary")
    data object Month : HeldFilter("month", "This month")
    data object Year : HeldFilter("year", "This year")

    // The first and the last day, both counted.
    data class Dates(val from: LocalDate, val to: LocalDate) : HeldFilter("$from/$to", "")

    // What the filter's button says.
    fun label(now: Long): String = when {
        this !is Dates -> name
        from == to -> longDay(from, now)
        YearMonth.from(from) == YearMonth.from(to) -> "${from.dayOfMonth} to ${longDay(to, now)}"
        else -> "${longDay(from, now)} to ${longDay(to, now)}"
    }

    // The times it keeps, the end not included.
    fun span(now: Long): LongRange? {
        val today = localDate(now)
        val (from, to) = when (this) {
            is Month -> today.withDayOfMonth(1).let { it to it.plusMonths(1) }
            is Year -> today.withDayOfYear(1).let { it to it.plusYears(1) }
            is Dates -> from to to.plusDays(1)
            else -> return null
        }
        return midnight(from) until midnight(to)
    }

    // What the page says when it has no meeting for these words, or for the filter alone.
    fun nothing(words: Int, now: Long): String =
        if (words == 0) none(now) else "No meeting${of(now)} has ${if (words == 1) "this word" else "these words"}."

    private fun none(now: Long) = when (this) {
        All -> "No meetings yet"
        Approve -> "No meeting has tasks to approve."
        NoSummary -> "Every meeting has a summary."
        Month, Year -> "No meetings ${name.lowercase()}."
        is Dates -> "No meetings ${if (from == to) "on" else "from"} ${label(now)}."
    }

    private fun of(now: Long) = when (this) {
        All -> ""
        Approve -> " with tasks to approve"
        NoSummary -> " without a summary"
        Month, Year -> " of ${name.lowercase()}"
        is Dates -> " of ${label(now)}"
    }

    companion object {
        fun of(code: String): HeldFilter {
            val days = code.split('/')
            return listOf(Approve, NoSummary, Month, Year).firstOrNull { it.code == code }
                ?: if (days.size == 2) Dates(LocalDate.parse(days[0]), LocalDate.parse(days[1])) else All
        }
    }
}

private fun blank(m: Row, field: String) = m.str(field).isNullOrBlank()

private fun endOf(m: Row) = m.endsAt ?: m.startsAt ?: 0L

// A day in the calendar without people or a call, or time kept free, is a meeting only once something came out of it.
private fun isMeeting(m: Row): Boolean {
    val made = !blank(m, "summary") || !blank(m, "notes") || jsonList(m.str("decisions")).isNotEmpty()
    return made || !(isEvent(m) || isBlock(m))
}

// Each event once, newest first. Of two copies the one with a summary stays, then the one of work.
private fun once(rows: List<Row>): List<Row> = uniqueEvents(
    rows.sortedWith(
        compareByDescending<Row> { it.startsAt }.thenBy { blank(it, "summary") }.thenBy { it.profile != WORK }
    )
)

// The meetings that have begun, newest first.
fun heldMeetings(meetings: List<Row>, now: Long): List<Row> =
    once(liveRows(meetings).filter { (it.startsAt ?: Long.MAX_VALUE) <= now && isMeeting(it) })

// The ones still to come, the nearest first.
private fun comingMeetings(meetings: List<Row>, now: Long): List<Row> =
    once(liveRows(meetings).filter { (it.startsAt ?: 0L) > now && isMeeting(it) }).reversed()

fun keepMeetings(rows: List<Row>, items: List<Row>, filter: HeldFilter, now: Long): List<Row> {
    val span = filter.span(now)
    val asked by lazy {
        val open = items.filter { !it.deleted && (it.status == "suggested" || it.status == "unassigned") }
        open.mapTo(HashSet()) { it.profile to it.meetingId }
    }
    return rows.filter { m ->
        when (filter) {
            HeldFilter.Approve -> (m.profile to m.id) in asked
            HeldFilter.NoSummary -> endOf(m) <= now && blank(m, "summary")
            else -> span == null || (m.startsAt ?: 0L) in span
        }
    }
}

class MonthRows<T>(val label: String, val rows: List<T>)

// Rows with the newest first, by the month they are of.
fun <T> byMonth(rows: List<T>, now: Long, at: (T) -> Long): List<MonthRows<T>> =
    rows.groupBy { monthName(at(it), now) }.map { (label, of) -> MonthRows(label, of) }

// The line that opens one more month: "November and before", or the month alone when it is the last.
fun olderLabel(months: List<MonthRows<*>>, open: Int): String? {
    val next = months.getOrNull(open)?.label
    return if (next == null || open == months.lastIndex) next else "$next and before"
}

// Why a meeting was found.
sealed interface Why {
    val line: String

    class Said(val spot: Spot) : Why {
        override val line = if (spot.who.isEmpty()) spot.sentence else "${firstName(spot.who)}: ${spot.sentence}"
    }

    data object Name : Why {
        override val line = "In the name"
    }

    class With(who: String) : Why {
        override val line = "With $who"
    }

    class Text(override val line: String) : Why
}

class FoundMeeting(val meeting: Row, val why: Why)

private fun hasAll(text: String, words: List<String>) = text.lowercase().let { low -> words.all { it in low } }

private fun namesOf(m: Row) = peopleOf(m).map(::displayName)

private fun plainLines(text: String?) =
    summaryLines(text.orEmpty().lines().filterNot { it.trim().startsWith('#') }.joinToString("\n"))

private fun whyFound(m: Row, words: List<String>, people: List<String>): Why {
    val who = namesOf(m).firstOrNull { n ->
        if (words.isEmpty()) people.any { it in n.lowercase() } else hasAll(n, words)
    }
    return when {
        words.isNotEmpty() && hasAll(meetingTitle(m), words) -> Why.Name
        who != null -> Why.With(who)
        else -> bestLine(m, words)?.let(Why::Text) ?: Why.Name
    }
}

// The first of the lines written about it with the most words.
private fun bestLine(m: Row, words: List<String>): String? {
    val lines = jsonList(m.str("decisions")) +
        listOf("summary", "notes").flatMap { plainLines(m.str(it)) }.flatMap { it.split(SENTENCE) }
    fun hits(line: String) = line.lowercase().let { low -> words.count { it in low } }
    return lines.maxByOrNull(::hits)?.takeIf { hits(it) > 0 }?.trim()
}

private fun writtenHas(m: Row, words: List<String>): Boolean {
    val written = listOf("title", "notes", "summary", "decisions").map { m.str(it).orEmpty() }
    return hasAll((written + namesOf(m)).joinToString(" "), words)
}

// The meetings with every word in what is written about them or in what was said, heard by meeting key: those held with
// the newest first, then those to come.
fun findMeetings(
    meetings: List<Row>,
    items: List<Row>,
    filter: HeldFilter,
    query: Query,
    heard: Map<String, Spot>,
    now: Long
): List<FoundMeeting> {
    val words = query.words + query.tags
    val rows = heldMeetings(meetings, now) + comingMeetings(meetings, now)
    return keepMeetings(rows, items, filter, now).filter { attends(it, query.people) }.mapNotNull { m ->
        val spot = heard[m.key].takeIf { words.isNotEmpty() }
        when {
            spot != null -> FoundMeeting(m, Why.Said(spot))
            writtenHas(m, words) -> FoundMeeting(m, whyFound(m, words, query.people))
            else -> null
        }
    }
}

// A line of the Decisions page: a meeting's first decision, or a summary that is on its way or could not be made.
enum class Made { Decided, Waiting, Missing }

class LatestLine(val meeting: Row, val made: Made)

private fun madeOf(m: Row, now: Long): Made? {
    val state = meetingState(m, now)
    return when {
        decisionsOf(m).isNotEmpty() -> Made.Decided
        endOf(m) > now || endOf(m) <= now - WAIT_DAYS * DAY_MS || !blank(m, "summary") -> null
        state == MState.Waiting -> Made.Waiting
        state == MState.Missing -> Made.Missing
        else -> null
    }
}

// The newest meetings that decided something, and in their place those of the last days without a summary.
fun latestLines(held: List<Row>, now: Long): List<LatestLine> {
    var unmade = 0
    return held.asSequence().mapNotNull { m -> madeOf(m, now)?.let { LatestLine(m, it) } }
        .filter { it.made == Made.Decided || unmade++ < WAITING }.take(LATEST).toList()
}

// "Ada, Alan and Grace".
fun namesLine(people: List<String>): String {
    val names = people.map { firstName(displayName(it)) }
    val shown = if (names.size > NAMES) names.take(NAMES - 1) + "${names.size - NAMES + 1} more" else names
    return listOf(shown.dropLast(1).joinToString(", "), shown.lastOrNull().orEmpty())
        .filter { it.isNotEmpty() }.joinToString(" and ")
}

private val WEEKDAY = DateTimeFormatter.ofPattern("EEEE", Locale.ENGLISH)

// "Every Wednesday at 10:30, with Ada, Alan and Grace". The day, the time and the people are of the meeting that comes
// next, or else of the newest.
fun rhythmOf(members: List<Row>, next: Row?): String {
    val of = next ?: members.firstOrNull()
    val at = of?.startsAt ?: return ""
    val day = WEEKDAY.format(localDate(at))
    val often = when (cadenceOf(members)) {
        "Daily" -> "Every day"
        "Weekly" -> "Every $day"
        "Every 2 weeks" -> "Every other $day"
        "Monthly" -> "Every month"
        else -> null
    }
    val people = namesLine(seriesPeople(listOf(of)))
    return listOfNotNull(often?.let { "$it at ${clock(at)}" }, "with $people".takeIf { people.isNotEmpty() })
        .joinToString(", ").replaceFirstChar { it.uppercase() }
}

// meeting is where it comes from, task is there when it is one of mine.
class SeriesTodo(val text: String, val who: String, val meeting: Row, val task: Row? = null)

// What a series still has to do: my open tasks with the newest first, then what others took on in its latest meeting.
fun seriesTodos(members: List<Row>, items: List<Row>): List<SeriesTodo> {
    val open = items.filter { !it.deleted && it.status == "open" }.groupBy { it.profile to it.meetingId }
    val mine = members.flatMap { m ->
        open[m.profile to m.id].orEmpty().map { r ->
            val who = r.str("assignee")?.ifBlank { null }?.let { firstName(displayName(it)) } ?: "You"
            SeriesTodo(taskTitle(r), who, m, r)
        }
    }
    val theirs = members.firstOrNull()?.let { m ->
        othersOf(m).map { SeriesTodo(it.what, firstName(displayName(it.who)), m) }
    }
    return (mine + theirs.orEmpty()).take(SERIES_ROWS)
}

// What one meeting of a series was about.
fun aboutMeeting(m: Row): String {
    val said = plainLines(m.str("summary")).firstOrNull()?.split(SENTENCE)?.first()
    return (said ?: decisionsOf(m).firstOrNull() ?: meetingTitle(m)).trim().trimEnd('.')
}
