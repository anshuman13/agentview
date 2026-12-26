package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.stateLine
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatCrons
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.shownRows

private const val ROUTINES_SHOWN = 7

// Everything that runs by itself: the hub's routines, the Slack check, the timers of open chats, and folded those that
// are off or have run. The first group has no heading, since the page's title already names it.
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
    var opened by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val asked by hub.shell.pageAsk.collectAsStateWithLifecycle()
    LaunchedEffect(asked) {
        if (asked == PageAsk.NewRoutine) {
            making = RoutineForm()
            hub.shell.pageAsk.value = null
        }
    }
    val chats by hub.store.state.select { openChats(it.live) }
    val crons = rememberChatCrons(hub, chats)
    val byJob = remember(st.runs) { runsByJob(st.runs) }
    val groups = remember(st.jobs, profile, byJob, crons, chats, now) {
        routineGroups(jobsOf(st.jobs, profile), byJob, crons, chats, now)
    }
    val rows = JobRows(hub, st, byJob, actions, now, nav.onOpen)
    val open = { group: String -> opened += group }
    LazyColumn(modifier.fillMaxWidth()) {
        if (groups.routines.isEmpty() && groups.folded.isEmpty()) {
            noRoutines(hub.readOnly) { making = presetForm(it) }
        }
        routineSection(groups.routines, rows, ON in opened) { open(ON) }
        item(key = "watching") { SectionHeader("Watching") }
        item(key = "slack") { SlackRow(hub, st.items, now, nav.onTask) }
        inChatsSection(groups.inChats, now, IN_CHATS in opened, { open(IN_CHATS) }, nav.onChat)
        itemGroup(
            FOLDED,
            groups.folded,
            { it.key },
            open = FOLDED in opened,
            onOpen = { open(FOLDED) },
            limit = 0,
            more = { "Show $it off or finished" },
            start = Tokens.listPad
        ) { JobRow(rows, it) }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    making?.let { form ->
        NewRoutineSheet(hub, profile ?: WORK, form, { actions.create(it, "Routine created") }) { making = null }
    }
}

private const val ON = "On"
private const val IN_CHATS = "In chats"
private const val FOLDED = "Off or finished"

// What every routine row on the page needs beside its own job.
private class JobRows(
    val hub: Hub,
    val st: CodexState,
    val byJob: Map<Pair<String, String?>, List<Row>>,
    val actions: TaskActions,
    val now: Long,
    val onOpen: (Row) -> Unit
)

// Every failed one shows, however many there are.
private fun LazyListScope.routineSection(jobs: List<Row>, rows: JobRows, open: Boolean, onOpen: () -> Unit) {
    val failed = jobs.count { jobState(it, rows.byJob.of(it), rows.now) == JobState.Failed }
    val shown = shownRows(jobs.size, open, maxOf(ROUTINES_SHOWN, failed))
    items(jobs.take(shown), key = { it.key }) { JobRow(rows, it) }
    if (shown < jobs.size) {
        item(key = "more-routines") { MoreRow("Show ${jobs.size - shown} more", onOpen, start = Tokens.listPad) }
    }
}

private fun LazyListScope.inChatsSection(
    timers: List<ChatTimer>,
    now: Long,
    open: Boolean,
    onOpen: () -> Unit,
    onChat: (String) -> Unit
) = itemGroup(
    IN_CHATS,
    timers.withIndex().toList(),
    { "chat-${it.index}" },
    open = open,
    onOpen = onOpen,
    start = Tokens.listPad
) { (_, t) ->
    ItemRow(t.chat.title, { onChat(t.chat.session) }, RowLead.None, line = timerLine(t.cron, now))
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

private fun LazyListScope.noRoutines(readOnly: Boolean, onPick: (JobPreset) -> Unit) {
    item(key = "none") {
        EmptyState("No routines yet", hint = "A routine runs a prompt on a schedule and sends you the result")
    }
    if (readOnly) return
    itemGroup("Start with", JOB_PRESETS, { it.name }, true, {}) { p ->
        ItemRow(p.name, { onPick(p) }, RowLead.None, line = describeSchedule(p.schedule))
    }
}

@Composable
private fun JobRow(rows: JobRows, j: Row) {
    val own = rows.byJob.of(j)
    val line = routineLine(j, own, rows.st.paused, rows.now)
    ItemRow(
        jobName(j),
        { rows.onOpen(j) },
        RowLead.None,
        line = line.state?.let { stateLine(it.label, it.color(), line.text) } ?: line.text,
        menu = if (rows.hub.readOnly) {
            null
        } else {
            { close -> JobMenu(rows.hub, rows.actions, j, canRunNow(j, own, rows.now), close) }
        }
    )
}

@Composable
private fun JobState.color() = when (this) {
    JobState.Running -> palette.fgMuted
    JobState.Failed -> palette.err
    JobState.Queued, JobState.Off -> palette.fgMuted
}
