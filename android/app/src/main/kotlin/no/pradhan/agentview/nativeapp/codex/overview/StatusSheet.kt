package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setCodexFilter
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.setup.FixNote
import no.pradhan.agentview.nativeapp.codex.setup.Note
import no.pradhan.agentview.nativeapp.codex.setup.SetupList
import no.pradhan.agentview.nativeapp.codex.setup.goOn
import no.pradhan.agentview.nativeapp.codex.syncLine
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.av
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// Open tasks the hub added from a thread, newest first (web StatusLine added).
private fun added(items: List<Row>) =
    items.filter { !it.deleted && it.status == "open" && !it.groupName.isNullOrEmpty() }.sortedByDescending {
        it.statusTime
    }

private val TABS = listOf("Activity", "Routines", "Settings")

// The Status sheet over the page it was opened on. onRoute opens a routine.
@Composable
fun StatusHost(hub: Hub, onRoute: (String) -> Unit) {
    val on by hub.shell.status.collectAsStateWithLifecycle()
    if (!on) return
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val now = remember(st) { System.currentTimeMillis() }
    val close = { hub.shell.status.value = false }
    StatusSheet(hub, st, now, close) {
        close()
        onRoute(it)
    }
}

// The Status sheet (web StatusSheet): what is broken with its fix, then the Activity, Routines and Settings tabs.
@Composable
private fun StatusSheet(
    hub: Hub,
    st: CodexState,
    now: Long,
    onDismiss: () -> Unit,
    onRoute: (String) -> Unit
) {
    var tab by rememberSaveable { mutableStateOf(TABS[0]) }
    Sheet(onDismiss, "Status", padded = false) {
        SetupList(hub, onDismiss)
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
    if (jobs.isEmpty()) EmptyState("No routines yet")
    Column {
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
        pausedText(st.paused, now).takeIf { it.isNotEmpty() }?.let { ListRow(it) }
        val calendars = failedCalendars(st.scans)
        shownScans(st.scans).forEach { h ->
            val (text, bad) = scanText(h, now)
            val line = if (bad) AnnotatedString(text, SpanStyle(color = av.err)) else text
            if (h in calendars && !hub.readOnly) CalendarRow(hub, h, line) else ListRow(line)
        }
    }
}

// A calendar that could not be read, with the page on the Mac that connects it again.
@Composable
private fun CalendarRow(hub: Hub, scan: SyncScan, line: CharSequence) {
    val id = "scan:${scan.scan}"
    var told by remember(id) { mutableStateOf<String?>(null) }
    val open = {
        told = null
        hub.setup.connectors(id, calendarAccount(scan)) { told = goOn("Reconnect") }
    }
    ListRow(line, trailing = {
        if (hub.setup.busy == id) Note("Working") else Button("Reconnect", open, size = ButtonSize.Sm)
    })
    FixNote(hub, id, told)
}
