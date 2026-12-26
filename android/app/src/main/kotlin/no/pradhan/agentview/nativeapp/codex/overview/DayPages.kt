package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.tasks.End
import no.pradhan.agentview.nativeapp.codex.tasks.taskLine
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.thread.Leads
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.doneSwipe

// The pages behind what Mordin says: All of today, its tasks without a time, and what waits for an account.

const val TODAY_ROUTE = "today"
const val ANY_ROUTE = "today:any"
const val WAITS_ROUTE = "waits"
val DAY_ROUTES = setOf(TODAY_ROUTE, ANY_ROUTE, WAITS_ROUTE)

// How many tasks without a time show at first and with each tap on Show the next.
private const val ANY_ROWS = 8

class DayLinks(
    val onTask: (Row) -> Unit,
    val onMeeting: (Row) -> Unit,
    val push: (String) -> Unit,
    val pop: () -> Unit,
    // Adds a task, null where nothing can be written.
    val add: (() -> Unit)? = null
)

@Composable
internal fun DayPages(
    route: String?,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    links: DayLinks
) = Column(Modifier.fillMaxSize()) {
    val full = st.full?.takeIf { it.until > now }
    PageHeader(titleOf(route, full), links.pop) {
        links.add?.takeIf { route == TODAY_ROUTE }?.let { IconBtn("add", "Add task", it) }
    }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16)) {
        if (route == WAITS_ROUTE) WaitRows(full) else DayRows(route, st, profile, now, actions, links)
    }
}

private fun titleOf(route: String?, full: FullAccounts?) = when (route) {
    TODAY_ROUTE -> "All of today"
    ANY_ROUTE -> "Any time today"
    else -> full?.let { "What waits until ${clock(it.until)}" } ?: "What waits"
}

@Composable
private fun DayRows(
    route: String?,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    links: DayLinks
) {
    val day = remember(st.items, st.meetings, profile, now / MINUTE_MS) {
        homeDayOf(st.items, st.meetings, profile, now)
    }
    val open = { r: Row -> if (r.table == "meetings") links.onMeeting(r) else links.onTask(r) }
    val does = DayRowDoes(open, actions, lines = true)
    if (route == ANY_ROUTE) return AnyRows(day.any, st, now, does)
    val parts = listOf("Late" to day.late, "Before lunch" to day.before, "After lunch" to day.after)
    parts.filter { it.second.isNotEmpty() }.forEach { (label, entries) ->
        GroupHeading(label)
        DayEntries(entries, st, now, does)
    }
    if (day.any.isEmpty()) return
    GroupHeading("Any time today")
    DayEntries(day.any.take(ANY_FIRST), st, now, does)
    day.untimed?.let { ItemRow(it, { links.push(ANY_ROUTE) }, RowLead.Blank, trailing = { Leads() }) }
}

@Composable
private fun AnyRows(any: List<DayEntry>, st: CodexState, now: Long, does: DayRowDoes) {
    var shown by rememberSaveable { mutableIntStateOf(ANY_ROWS) }
    DayEntries(any.take(shown), st, now, does)
    val left = minOf(any.size - shown, ANY_ROWS)
    if (left > 0) Button("Show the next $left", { shown += ANY_ROWS }, Modifier.padding(Tokens.listPad))
}

// What a tap on a row of the day opens, and what ticks a task off. lines says under a task what it is about.
class DayRowDoes(val open: (Row) -> Unit, val tasks: TaskActions, val lines: Boolean = false)

@Composable
internal fun DayEntries(entries: List<DayEntry>, st: CodexState, now: Long, does: DayRowDoes) {
    val rows = remember(st.items, st.meetings) { (st.items + st.meetings).associateBy { it.table to it.key } }
    entries.forEach { e -> rows[(if (e.meeting) "meetings" else "items") to e.key]?.let { DayRow(e, it, now, does) } }
}

// A meeting has its time, a task a ring that ticks it off and how late it is or its time.
@Composable
private fun DayRow(e: DayEntry, row: Row, now: Long, does: DayRowDoes) {
    val open = { does.open(row) }
    if (e.meeting) return ItemRow(meetingTitle(row), open, RowLead.Blank, time = clock(e.at))
    val time: CharSequence? = when {
        e.at < dayStart(now) -> AnnotatedString(lateFor(e.at, now), SpanStyle(color = av.err))
        hasTime(e.at) -> clock(e.at)
        else -> null
    }
    val done = { does.tasks.done(row, "${taskTitle(row)} is done") }
    val line = if (does.lines) taskLine(row, End.Time, now, LocalMeetingTitles.current) else null
    val start = doneSwipe(done)
    ItemRow(taskTitle(row), open, RowLead.Ring(RingState.Task), line = line, time = time, onRing = done, start = start)
}

@Composable
private fun WaitRows(full: FullAccounts?) {
    val free = "when an account is free again"
    val line = if (full == null) "An account is free again." else "All of it runs in this order $free."
    Text(line, Modifier.padding(Tokens.listPad), style = Type.body, color = av.fgMuted)
    full?.waits.orEmpty().forEach { w ->
        val at = w.since?.let { "since ${clock(it)}" } ?: w.due?.let { "due ${clock(it)}" }
        ListRow(w.what, trailing = { if (at != null) Text(at, style = Type.meta, color = av.fgMuted) })
    }
}
