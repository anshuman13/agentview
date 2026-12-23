package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.meetings.TimeText
import no.pradhan.agentview.nativeapp.codex.overview.briefsByDay
import no.pradhan.agentview.nativeapp.codex.overview.homeNeeds
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.LocalRowFill
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.scrollInSheet
import no.pradhan.agentview.nativeapp.ui.select

// The morning briefs of the day that starts at day, over the thread.
@Composable
internal fun BriefSheet(hub: Hub, st: CodexState, profile: String?, now: Long, day: Long, links: BriefLinks) {
    val titles = LocalMeetingTitles.current
    val live by hub.store.state.select { it.live }
    val scope = rememberCoroutineScope()
    var loading by remember { mutableStateOf(false) }
    val minute = now / MINUTE_MS
    val briefs = remember(st.briefs, profile, day) { briefsByDay(st.briefs, profile)[day].orEmpty() }
    val view = remember(briefs, st.items, st.meetings, minute, loading) {
        briefView(briefs, BriefItems(st, now, profile == null, titles), loading)
    }
    val needs = remember(live, st.items, profile, minute) { homeNeeds(live, st.items, profile, now).isNotEmpty() }
    val retry = {
        scope.launch {
            loading = true
            hub.codex.sync()
            loading = false
        }
        Unit
    }
    PageSheet(links.close, handle = true) {
        Column(Modifier.fillMaxHeight()) {
            BriefHead(briefWhen(briefs), briefNote(briefs), links.close)
            Box(Modifier.weight(1f).fillMaxWidth()) { BriefBody(view, sameDay(day, now), links, retry) }
            if (needs && view is BriefView.Parts) {
                ButtonRow(Modifier.padding(vertical = Tokens.sp6)) {
                    Button(
                        "Go through what needs you",
                        links.goThrough,
                        Modifier.weight(1f),
                        variant = ButtonVariant.Filled
                    )
                }
            }
        }
    }
}

@Composable
private fun BriefHead(at: String?, note: String?, onClose: () -> Unit) = Column {
    Row(Modifier.fillMaxWidth().padding(end = Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(start = Tokens.listPad)) {
            Text("Morning brief", Modifier.semantics { heading() }, style = Type.title, color = av.fg)
            if (at != null) Text(at, style = Type.meta, color = av.fgMuted)
        }
        IconBtn("close", "Close", onClose)
    }
    if (note != null) {
        Text(
            note,
            Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp2),
            style = Type.meta,
            color = av.fgMuted
        )
    }
}

@Composable
private fun BriefBody(view: BriefView, today: Boolean, links: BriefLinks, onRetry: () -> Unit) = when (view) {
    BriefView.Loading -> Loading("Loading the brief…")
    BriefView.Failed -> EmptyState("Could not load the brief", "The thread behind it still works", small = false) {
        Button("Try again", onRetry, variant = ButtonVariant.Filled)
    }
    BriefView.Empty -> NothingPlanned(today, links.addTask)
    is BriefView.Parts -> CompositionLocalProvider(LocalRowFill provides av.containerLow) {
        Column(Modifier.scrollInSheet().padding(bottom = Tokens.sp8)) {
            view.parts.forEach { (part, items) ->
                GroupHeading(part.title)
                items.forEach { BriefRow(it, links.open) }
            }
        }
    }
}

@Composable
private fun NothingPlanned(today: Boolean, onAdd: () -> Unit) {
    if (!today) return EmptyState("Nothing left from this day", small = false)
    EmptyState(
        "Nothing planned today",
        "Your meetings, tasks and the people who wait for you show here each morning",
        small = false
    ) { Button("Add a task", onAdd, variant = ButtonVariant.Filled) }
}

@Composable
private fun BriefRow(item: BriefItem, onOpen: (Opens) -> Unit) {
    val lead = leadOf(item)
    val row = item.row
    if (row == null) {
        Text(
            listOfNotNull(item.title, item.line).joinToString(": "),
            Modifier.fillMaxWidth().padding(vertical = Tokens.sp4)
                .padding(start = if (lead is RowLead.Time) TimeText else Tokens.ringText, end = Tokens.listPad),
            style = Type.meta,
            color = av.fgMuted
        )
        return
    }
    val opens = if (row.table == "meetings") Opens.Meeting(row) else Opens.Task(row)
    ItemRow(item.title, { onOpen(opens) }, lead, line = item.line)
}

private fun leadOf(item: BriefItem): RowLead = when (item.part) {
    BriefPart.Needs -> RowLead.Ring(RingState.NeedsYou)
    BriefPart.Today -> RowLead.Time(item.at?.let(::clock).orEmpty())
    BriefPart.Wait -> RowLead.Ring(RingState.Task)
    BriefPart.Closed -> RowLead.Ring(RingState.Done)
}
