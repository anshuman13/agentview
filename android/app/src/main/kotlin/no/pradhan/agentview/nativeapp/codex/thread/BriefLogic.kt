package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.closedByCodex
import no.pradhan.agentview.nativeapp.codex.closedMeta
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.dueText
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingSays
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.MorningRow
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.overview.liveMorning
import no.pradhan.agentview.nativeapp.codex.overview.needLine
import no.pradhan.agentview.nativeapp.codex.overview.needOf
import no.pradhan.agentview.nativeapp.codex.overview.originOf
import no.pradhan.agentview.nativeapp.codex.overview.parseMorningRows
import no.pradhan.agentview.nativeapp.codex.overview.stepsLine
import no.pradhan.agentview.nativeapp.codex.rowProfile
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// The morning brief: what the greeting counts, and the parts of its sheet.

private const val MEETINGS = "meetings"
private val CLOCK = Regex("^\\d\\d:\\d\\d")
private val DUE = Regex("and (\\d+) tasks? today")

// How many meetings and tasks the day had when the brief was made, which does not change later.
private class DayCounts(val meetings: List<MorningRow>, val tasks: Int)

private fun rowsOf(brief: Row) = parseMorningRows(brief.str("rows")).orEmpty()

// The rows also list tasks without a date; the brief's title has how many are due.
private fun dueCount(brief: Row) = DUE.find(brief.text.orEmpty())?.groupValues?.get(1)?.toIntOrNull()
    ?: rowsOf(brief).count { it.section == "tasks" }

private fun countsOf(briefs: List<Row>) =
    DayCounts(briefs.flatMap(::rowsOf).filter { it.section == MEETINGS }, briefs.sumOf(::dueCount))

private fun counted(n: Int, one: String) = if (n == 0) "no ${one}s" else plural(n, one)

// "Good morning. You have 3 meetings and 3 tasks today. The first is Rollout review at 10:00."
fun greeting(briefs: List<Row>): String {
    val day = countsOf(briefs)
    val has = "Good morning. You have ${counted(day.meetings.size, "meeting")} and ${counted(day.tasks, "task")} today."
    // An all-day event has no clock time.
    val first = day.meetings.filter { CLOCK.containsMatchIn(it.meta) }.minByOrNull { it.meta } ?: return has
    val which = if (day.meetings.size == 1) "The meeting" else "The first"
    return "$has $which is ${first.title} at ${CLOCK.find(first.meta)?.value}."
}

// The line of the thread's Morning brief row: "3 meetings, 3 tasks".
fun briefLine(briefs: List<Row>): String? {
    val day = countsOf(briefs)
    return listOf(day.meetings.size to "meeting", day.tasks to "task").filter { it.first > 0 }
        .joinToString(", ") { (n, word) -> plural(n, word) }.ifEmpty { null }
}

private val LONG_DAY = DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.ENGLISH)

// "Wednesday 23 December · 08:30".
fun briefWhen(briefs: List<Row>): String? {
    val at = briefs.mapNotNull { it.long("to_at") }.maxOrNull() ?: return null
    return "${LONG_DAY.format(Instant.ofEpochMilli(at).atZone(codexZone))} · ${clock(at)}"
}

// A task Mordin closed, with the proof it found.
data class ClosedTask(val row: Row, val proof: String?, val url: String?)

// The tasks closed since the brief before. One that was opened again is left out, also when it was closed once more
// since: a later brief says that.
fun closedTasks(briefs: List<Row>, items: List<Row>): List<ClosedTask> {
    val byKey = items.filterNot { it.deleted }.associateBy { it.key }
    return briefs.flatMap { b ->
        val until = b.long("to_at") ?: Long.MAX_VALUE
        rowsOf(b).filter { it.section == "closed" }.mapNotNull { byKey["${b.profile}:${it.item}"] }
            .filter { (it.times["status"] ?: 0L) <= until }
    }.mapNotNull { r ->
        val by = closedByCodex(r.tags, r.text)?.takeIf { isClosed(r) } ?: return@mapNotNull null
        ClosedTask(r, by.reason.ifEmpty { null }, safeHref(by.url))
    }
}

fun closedSentence(n: Int) = "I closed ${plural(n, "task")} that ${if (n == 1) "was" else "were"} already done."

// What you noted for yourself the evening before.
fun briefNote(briefs: List<Row>): String? = briefs.flatMap(::rowsOf).filter { it.section == "note" }
    .joinToString("\n") { if (it.meta.isEmpty()) it.title else "${it.meta}: ${it.title}" }.ifEmpty { null }

// The parts of the sheet, in order.
enum class BriefPart(val title: String) {
    Needs("Needs you"),
    Today("Today"),
    Wait("Can wait"),
    Closed("Closed by Mordin")
}

// One line of a part. row is the task or meeting a tap opens; without one it is a fact, such as the free time. at is
// the clock time that stands before it.
data class BriefItem(
    val part: BriefPart,
    val title: String,
    val line: String? = null,
    val row: Row? = null,
    val at: Long? = null
)

private fun partOf(section: String, timed: Boolean): BriefPart? = when (section) {
    "asks", "said", "maybe" -> BriefPart.Needs
    MEETINGS, "plan" -> BriefPart.Today
    "tasks" -> if (timed) BriefPart.Today else BriefPart.Wait
    "left", "waiting" -> BriefPart.Wait
    "closed" -> BriefPart.Closed
    else -> null
}

// Turns the brief's rows into the sheet's lines with what is known of them now. all: work and personal are shown
// together, so a task says which it is.
class BriefItems(
    private val st: CodexState,
    private val now: Long,
    private val all: Boolean,
    private val titles: (String) -> String?
) {
    private val says by lazy { MeetingSays(st.meetings, st.items, now) }

    fun of(brief: Row): List<BriefItem> {
        fun byId(rows: List<Row>) = rows.filter { it.profile == brief.profile }.associateBy { it.id }
        val items = byId(st.items)
        val meetings = byId(st.meetings)
        val day = brief.long("from_at") ?: now
        return liveMorning(rowsOf(brief), items, meetings, day, now).mapNotNull { r ->
            itemOf(r, r.item?.let(items::get) ?: r.meeting?.let(meetings::get), dayEnd(day))
        }
    }

    private fun itemOf(r: MorningRow, row: Row?, end: Long): BriefItem? {
        val at = if (r.section == MEETINGS) row?.startsAt else row?.at
        val timed = hasTime(at) && at != null && at < end
        val part = partOf(r.section, timed) ?: return null
        return when {
            row == null -> BriefItem(part, r.title, r.meta.ifEmpty { null })
            r.section == MEETINGS ->
                BriefItem(part, meetingTitle(row), says.coming(row), row, at.takeUnless { allDay(row) })
            else -> BriefItem(part, taskTitle(row), taskSays(r, row), row, at.takeIf { timed })
        }
    }

    private fun taskSays(r: MorningRow, task: Row): String? = when (r.section) {
        "closed" -> r.meta
        "said" -> "You said"
        "maybe" -> closedMeta(task)?.text ?: "Maybe done"
        else -> openSays(task)
    }?.ifEmpty { null }

    private fun openSays(task: Row) = when {
        isAsk(task) || task.status == "suggested" -> needLine(needOf(task), titles)
        task.at?.let { daysFrom(it, now) < 0 } == true -> dueText(task, now)
        else -> stepsLine(task)
            ?: originOf(task, titles).ifEmpty { if (all) rowProfile(task.profile) else null }
    }
}

// Where the sheet leads.
internal class BriefLinks(
    val open: (Opens) -> Unit,
    val addTask: () -> Unit,
    val goThrough: () -> Unit,
    val close: () -> Unit
)

// What the sheet shows.
sealed interface BriefView {
    data object Loading : BriefView

    data object Failed : BriefView

    data object Empty : BriefView

    data class Parts(val parts: List<Pair<BriefPart, List<BriefItem>>>) : BriefView
}

// loading: the brief is fetched again after it could not be read.
fun briefView(briefs: List<Row>, items: BriefItems, loading: Boolean): BriefView {
    val readable = briefs.filter { parseMorningRows(it.str("rows")) != null }
    if (readable.isEmpty()) return if (loading) BriefView.Loading else BriefView.Failed
    // A task can be in more than one section, and shows in the first part it has.
    val shown = readable.flatMap(items::of).sortedBy { it.part }.distinctBy { it.row?.key ?: (it.part to it.title) }
    // Every brief has the free time, which alone is no plan.
    val parts = shown.groupBy { it.part }.toList().map { (part, of) -> part to ordered(part, of) }
    return if (shown.none { it.row != null }) BriefView.Empty else BriefView.Parts(parts)
}

// Today goes by time, after what lasts all day; the facts are last.
private fun ordered(part: BriefPart, items: List<BriefItem>) =
    if (part == BriefPart.Today) items.sortedWith(compareBy({ it.row == null }, { it.at ?: 0L })) else items
