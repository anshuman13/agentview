package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatCrons
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// Everything that runs by itself: the hub's routines, the Slack check, the timers of open chats, and the one-offs that
// have run. The first group has no heading, since the page's title already names it.
@Composable
fun RoutinesPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    nav: RoutineNav,
    modifier: Modifier = Modifier
) {
    var making by rememberSaveable { mutableStateOf<RoutineForm?>(null) }
    var finishedOpen by rememberSaveable { mutableStateOf(false) }
    val chats by hub.store.state.select { openChats(it.live) }
    val crons = rememberChatCrons(hub, chats)
    val byJob = remember(st.runs) { runsByJob(st.runs) }
    val groups = remember(st.jobs, profile, byJob, crons, chats, now) {
        routineGroups(jobsOf(st.jobs, profile), byJob, crons, chats, now)
    }
    val rows = JobRows(hub, st, byJob, profile == null, actions, now, nav.onOpen)
    LazyColumn(modifier.fillMaxWidth()) {
        if (!hub.readOnly) item { NewRoutineButton { making = RoutineForm() } }
        if (groups.routines.isEmpty() && groups.finished.isEmpty()) {
            item { NoRoutines() }
            if (!hub.readOnly) item { PresetButtons { making = presetForm(it) } }
        }
        if (groups.routines.isNotEmpty()) item { Rows(groups.routines) { JobRow(rows, it) } }
        item { SectionHeader("Watching") }
        item { SlackRow(hub, st.items, now, nav.onTask) }
        inChatsSection(groups.inChats, now, nav.onChat)
        finishedSection(groups.finished, rows, finishedOpen) { finishedOpen = !finishedOpen }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    making?.let { NewRoutineSheet(hub, actions, profile ?: WORK, it) { making = null } }
}

// What every routine row on the page needs beside its own job.
private class JobRows(
    val hub: Hub,
    val st: CodexState,
    val byJob: Map<Pair<String, String?>, List<Row>>,
    val showProfile: Boolean,
    val actions: TaskActions,
    val now: Long,
    val onOpen: (Row) -> Unit
) {
    fun meta(j: Row, line: String) = if (showProfile) "$line · ${profileLabel(j.profile)}" else line
}

private fun LazyListScope.inChatsSection(timers: List<ChatTimer>, now: Long, onChat: (String) -> Unit) {
    if (timers.isEmpty()) return
    item { SectionHeader("In chats") }
    item {
        Rows(timers) { t ->
            ListRow(t.chat.title, timerLine(t.cron, now), oneLine = true, onClick = { onChat(t.chat.session) })
        }
    }
}

private fun LazyListScope.finishedSection(jobs: List<Row>, rows: JobRows, open: Boolean, onToggle: () -> Unit) {
    if (jobs.isEmpty()) return
    item { SectionHeader("Finished", jobs.size.toString(), open = open, onToggle = onToggle) }
    if (open) item { Rows(jobs) { FinishedRow(rows, it) } }
}

// Read when the page opens and when a chat starts or ends a turn, which is when its timers change. A Mac without the
// route shows none.
@Composable
private fun rememberChatCrons(hub: Hub, chats: List<OpenChat>): List<ChatCron> {
    val origin by hub.origin.collectAsStateWithLifecycle()
    var crons by remember(hub, origin) { mutableStateOf(emptyList<ChatCron>()) }
    val running = chats.filter { it.running }.map { it.id }.sorted()
    WhileStarted(origin, running) { attempt { hub.chatCrons() }.onSuccess { crons = it } }
    return crons
}

@Composable
private fun <T> Rows(rows: List<T>, row: @Composable (T) -> Unit) = Group {
    rows.forEachIndexed { i, r ->
        if (i > 0) Hairline()
        row(r)
    }
}

@Composable
private fun NewRoutineButton(onClick: () -> Unit) = Button(
    "New routine",
    onClick,
    Modifier.padding(start = Tokens.listPad, top = Tokens.sp4),
    size = ButtonSize.Sm,
    icon = "add"
)

@Composable
private fun NoRoutines() = EmptyState(
    "No routines yet",
    "A routine runs a prompt on a schedule, can add tasks, and sends you the result",
    icon = "history",
    hue = av.cJob
)

@Composable
private fun FinishedRow(rows: JobRows, j: Row) {
    val own = rows.byJob.of(j)
    ListRow(
        jobName(j),
        rows.meta(j, finishedLine(j, own, rows.now)),
        onClick = { rows.onOpen(j) },
        trailing = {
            if (own.firstOrNull()?.str("status") == "error") StateBadge(JobState.Failed)
            if (!rows.hub.readOnly) IconBtn("trash", "Delete ${jobName(j)}", { deleteJob(rows.actions, j) })
        }
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PresetButtons(onPick: (JobPreset) -> Unit) = FlowRow(
    Modifier.padding(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    JOB_PRESETS.forEach { p -> Button(p.name, { onPick(p) }, size = ButtonSize.Sm, icon = "sparkle") }
}

@Composable
private fun JobRow(rows: JobRows, j: Row) {
    val haptic = LocalHapticFeedback.current
    val own = rows.byJob.of(j)
    val state = jobState(j, own, rows.now)
    val menu = remember(j.key) { mutableStateOf(false) }
    ListRow(
        jobName(j),
        rows.meta(j, jobMeta(j, own, rows.st.paused, rows.now)),
        onClick = { rows.onOpen(j) },
        onLongClick = {
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            menu.value = true
        },
        trailing = {
            if (state != null) StateBadge(state)
            MoreButton(expanded = menu) { close ->
                JobMenu(rows.hub, rows.actions, j, canRunNow(j, own, rows.now), close)
            }
        }
    )
}
