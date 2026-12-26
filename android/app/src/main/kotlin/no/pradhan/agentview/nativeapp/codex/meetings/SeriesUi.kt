package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LeadLine
import no.pradhan.agentview.nativeapp.ui.QuietHeading
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// A meeting that comes back, on one page: how often and with whom, what is still to do, what was decided last and the
// way to all its meetings.

// The meetings of the series that were held, newest first. One that was held once and comes back has no series among
// the held.
private fun membersOf(meetings: List<Row>, key: String, now: Long): List<Row> {
    val (profile, title) = parseSeriesKey(key)
    return seriesMeetings(heldMeetings(meetings, now), profile, title, now)
        .ifEmpty { seriesMeetings(meetings, profile, title, now) }
}

private class Series(st: CodexState, key: String, now: Long) {
    val members = membersOf(st.meetings, key, now)
    val next = parseSeriesKey(key).let { (profile, title) -> nextInSeries(st.meetings, profile, title, now) }
    val title = (members.firstOrNull() ?: next)?.let(::meetingTitle)
    val rhythm = rhythmOf(members, next)
    val todos = seriesTodos(members, st.items)

    // The first decision of the newest meetings that decided something.
    val decided = loggedDecisions(members).filter { it.at == 0 }.take(SERIES_ROWS)
}

@Composable
internal fun SeriesPage(
    st: CodexState,
    key: String,
    now: Long,
    actions: TaskActions?,
    to: MeetingMoves,
    links: FindLinks
) {
    val s = remember(st.meetings, st.items, key, now / MINUTE_MS) { Series(st, key, now) }
    val title = s.title ?: return GonePage(to.back)
    TitledPage(title, s.rhythm, to.back, s.next?.let { m -> "Open the next one" to { to.meeting(m) } }) {
        if (s.todos.isNotEmpty()) item(key = "to-do") { GroupHeading("Still to do") }
        itemsIndexed(s.todos, key = { i, t -> "to-do-${t.task?.key ?: i}" }) { _, t -> TodoRow(t, actions, to) }
        if (s.decided.isNotEmpty()) item(key = "decided") { GroupHeading("Decided") }
        items(s.decided, key = { "decided-${it.key}" }) { DecisionRow(it, now, links, named = false) }
        if (s.members.isNotEmpty()) {
            item(key = "all") { LeadLine("All its meetings", { links.ofSeries(key) }) }
        }
    }
}

// The ring finishes one of mine. What someone else took on opens its meeting.
@Composable
private fun TodoRow(t: SeriesTodo, actions: TaskActions?, to: MeetingMoves) = ItemRow(
    t.text,
    { if (t.task != null) to.task(t.task) else to.meeting(t.meeting) },
    RowLead.Ring(RingState.Task),
    time = t.who,
    onRing = if (t.task != null && actions != null) ({ actions.done(t.task) }) else null,
    lined = true
)

// Its meetings by month, each with a line on what it was about.
@Composable
internal fun OccurrencesPage(meetings: List<Row>, key: String, now: Long, links: FindLinks) {
    var open by rememberSaveable(key) { mutableIntStateOf(MONTHS) }
    val months = remember(meetings, key, now / MINUTE_MS) {
        byMonth(membersOf(meetings, key, now), now) { it.startsAt ?: 0L }
    }
    TitledPage("Its meetings", "", links.pop) {
        monthRows(months, open, { it.key }, { QuietHeading(it) }, { open++ }) { m ->
            HeldRow(m, aboutMeeting(m), links::notes) { links.meeting(m) }
        }
    }
}

// The muted line under the title of a page.
@Composable
internal fun HeadLine(text: String) =
    Text(text, Modifier.padding(horizontal = Tokens.listPad), style = Type.subheadline, color = av.fgMuted)
