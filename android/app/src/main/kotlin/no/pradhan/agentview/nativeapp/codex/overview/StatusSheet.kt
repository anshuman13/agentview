package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.app.hub.setCodexFilter
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.syncLine
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

const val TASKS_SEEN = "codex:tasks:seen"

// Open tasks the hub added from a thread, newest first (web StatusLine added).
private fun added(items: List<Row>) =
    items.filter { !it.deleted && it.status == "open" && !it.groupName.isNullOrEmpty() }.sortedByDescending {
        it.statusTime
    }

// First on Home: new tasks since Tasks was last opened, running chats and the sync fact, then one line when calendars
// fail. New tasks opens Tasks, the rest the Status sheet.
@Composable
fun StatusLine(
    hub: Hub,
    st: CodexState,
    now: Long,
    onTasks: () -> Unit,
    push: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val failed = remember(st.scans) { failedCalendars(st.scans) }
    val running by hub.store.state.select { s -> s.live.count { it.running } }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val since = hub.prefs.getLong(TASKS_SEEN, 0L)
    val facts = lineFacts(st, added(st.items).count { it.statusTime > since }, running, now)
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = Tokens.listPad)) {
            facts.forEachIndexed { i, f ->
                Text(
                    (if (i > 0) " · " else "") + f.text,
                    Modifier.clickable { if (f.kind == "tasks") onTasks() else open = TABS[0] }
                        .padding(vertical = Tokens.sp4),
                    style = Type.footnote,
                    color = av.fgMuted
                )
            }
        }
        if (failed.isNotEmpty()) {
            ListRow(
                calendarsText(failed.size),
                leading = { AvIcon("warning", tint = av.warn) },
                compact = true,
                modifier = Modifier.heightIn(min = Tokens.touch),
                onClick = { open = SETTINGS_TAB }
            )
        }
    }
    open?.let { tab ->
        StatusSheet(hub, st, now, tab, { open = null }) {
            open = null
            push(it)
        }
    }
}

private fun lineFacts(st: CodexState, newTasks: Int, running: Int, now: Long) = statusFacts(
    newTasks,
    running,
    if (st.lastSync > 0) clock(st.lastSync) else "",
    pausedText(st.paused, now),
    if (st.reconnecting) "" else st.error.orEmpty()
)

private const val SETTINGS_TAB = "Settings"
private val TABS = listOf("Activity", "Routines", SETTINGS_TAB)

// The Status sheet (web StatusSheet): Activity, Routines and Settings tabs.
@Composable
private fun StatusSheet(
    hub: Hub,
    st: CodexState,
    now: Long,
    first: String,
    onDismiss: () -> Unit,
    onRoute: (String) -> Unit
) {
    var tab by rememberSaveable { mutableStateOf(first) }
    Sheet(onDismiss, "Status", padded = false) {
        ChipRow { TABS.forEach { t -> Chip(t, { tab = t }, on = t == tab) } }
        when (tab) {
            "Activity" -> Activity(st)
            "Routines" -> Routines(hub, st, onRoute)
            else -> StatusSettings(hub, st, now)
        }
    }
}

private class ActivityRow(val key: String, val at: Long, val what: String, val where: String)

private const val ACTIVITY_SHOWN = 40
private val DAY = DateTimeFormatter.ofPattern("EEEE d MMM", Locale.ENGLISH)

private fun activityDays(st: CodexState): List<Pair<String, List<ActivityRow>>> {
    val jobs = st.jobs.associateBy { it.id }
    val rows = added(st.items).map { ActivityRow(it.key, it.statusTime, it.str("title").orEmpty(), it.groupName!!) } +
        st.runs.mapNotNull { r ->
            val j = r.str("job_id")?.let { jobs[it] } ?: return@mapNotNull null
            val at = r.long("finished_at") ?: r.long("started_at") ?: return@mapNotNull null
            ActivityRow(r.key, at, jobName(j), if (r.str("status") == "error") "Routine failed" else "Routine")
        }
    return rows.sortedByDescending { it.at }.take(ACTIVITY_SHOWN).groupBy {
        DAY.format(Instant.ofEpochMilli(it.at).atZone(codexZone))
    }.toList()
}

@Composable
private fun Activity(st: CodexState) {
    val days = remember(st.items, st.runs, st.jobs) { activityDays(st) }
    if (days.isEmpty()) {
        EmptyState("Nothing yet")
        return
    }
    Column {
        days.forEach { (day, rows) ->
            SectionHeader(day)
            rows.forEach { ListRow(it.what, it.where.ifEmpty { null }) }
        }
    }
}

@Composable
private fun Routines(hub: Hub, st: CodexState, onRoute: (String) -> Unit) {
    val filter by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filter.takeIf { it != "all" }
    val jobs = st.jobs.filter { !it.deleted && matchesProfile(profile, it) }.sortedBy { jobName(it) }
    Column {
        ListRow("Autopilot", onClick = { onRoute("autopilot") })
        jobs.forEach { j -> ListRow(jobName(j), onClick = { onRoute("job:${j.key}") }) }
    }
}

private val SHOW = listOf("all", WORK, PERSONAL)

@Composable
private fun StatusSettings(hub: Hub, st: CodexState, now: Long) {
    val filter by hub.codexFilter.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    Column {
        SectionHeader("Show")
        ChipRow {
            SHOW.forEach { f ->
                Chip(if (f == "all") "All" else profileLabel(f), { hub.setCodexFilter(f) }, on = f == filter)
            }
        }
        SectionHeader("Scans")
        ListRow(syncLine(st, now), trailing = {
            Button("Sync now", { scope.launch { hub.codex.sync() } }, size = ButtonSize.Sm)
        })
        val calendars = failedCalendars(st.scans)
        shownScans(st.scans).forEach { h ->
            val (text, bad) = scanText(h, now)
            ListRow(
                if (bad) AnnotatedString(text, SpanStyle(color = av.err)) else text,
                trailing = if (h in calendars && !hub.readOnly) {
                    { Button("Reconnect", { hub.openConnectors(calendarAccount(h)) {} }, size = ButtonSize.Sm) }
                } else {
                    null
                }
            )
        }
    }
}
