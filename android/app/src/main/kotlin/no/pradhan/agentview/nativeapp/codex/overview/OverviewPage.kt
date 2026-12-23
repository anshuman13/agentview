package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.meetings.TimeText
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

private const val MORNING_READ = "morning:read"

// Where a tap on Home leads. onTasks takes the Tasks group to scroll to.
class HomeLinks(
    val onOpen: (Row) -> Unit,
    val onMeeting: (Row) -> Unit,
    val onTasks: (String?) -> Unit,
    val onGoThrough: () -> Unit,
    val onStatus: () -> Unit
)

// The line under Today starts where the titles above it do.
private fun moreStart(lists: HomeLists) = if (lists.today.isEmpty()) Tokens.ringText else TimeText

// The rows of Home, which stand under the thread (HomeLists.kt): the meeting that is on or about to start, the first
// rows of what needs you, the first of today with an unread morning brief before them, and at the end what is broken.
@Composable
fun OverviewPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    links: HomeLinks
) {
    val minute = now / MINUTE_MS
    var read by remember { mutableStateOf(hub.prefs.getStringSet(MORNING_READ, emptySet()).orEmpty()) }
    val mornings = remember(st.briefs, profile, minute) { morningBriefs(st.briefs, profile, now) }
    val unread = mornings.filter { it.key !in read }
    var reading by remember { mutableStateOf<List<Row>?>(null) }
    val live by hub.store.state.select { it.live }
    val lists = remember(live, st.items, st.meetings, profile, minute, unread.isEmpty()) {
        homeLists(HomeRows(live, st.items, st.meetings), profile, now, unread.isNotEmpty())
    }
    val connected by hub.connected.collectAsStateWithLifecycle()
    WhileStarted(connected) { if (connected) hub.setup.look() }
    val brief = unread.firstOrNull()?.let { b ->
        BriefRow(liveBrief(st, b, now).headline) {
            reading = unread
            read = (read.filter { k -> mornings.any { it.key == k } } + unread.map { it.key }).toSet()
            hub.prefs.edit().putStringSet(MORNING_READ, read).apply()
        }
    }
    val fault = faultLine(hub.setup.rows, st.scans)
    Column {
        lists.soon?.let { m -> SoonMeeting(m, now) { links.onMeeting(m) } }
        NeedsSection(lists.needs, now, actions, links) { hub.link.value = DeepLink(chat = it) }
        TodaySection(lists, brief) { d ->
            TodayRow(d, now, profile == null, actions) {
                if (d.row.table == "meetings") links.onMeeting(d.row) else links.onOpen(d.row)
            }
        }
        val left = leftLine(lists.more, lists.earlier)
        if (left != null) MoreRow(left, { links.onTasks(null) }, start = moreStart(lists))
        if (left == null && brief == null && lists.quiet) EmptyState("Nothing needs you")
        if (fault != null) MoreRow(fault, links.onStatus, start = Tokens.listPad)
    }
    reading?.let { MorningSheet(st, it, profile, now) { reading = null } }
}

@Composable
private fun NeedsSection(
    needs: List<Need.Home>,
    now: Long,
    actions: TaskActions,
    links: HomeLinks,
    onChat: (String) -> Unit
) {
    if (needs.isEmpty()) return
    Column {
        GroupHeading("Needs you")
        needs.take(NEEDS_ROWS).forEach { n ->
            key(n.key) {
                NeedRow(n, now, actions) {
                    when (n) {
                        is Need.Chat -> onChat(n.chat.id)
                        is Need.Ask -> links.onOpen(n.row)
                        is Need.Confirm -> links.onOpen(n.row)
                    }
                }
            }
        }
        if (needs.size > 1) MoreRow("Go through all ${needs.size}", links.onGoThrough)
    }
}

@Composable
private fun TodaySection(lists: HomeLists, brief: BriefRow?, row: @Composable (DayRow) -> Unit) {
    if (lists.today.isEmpty() && brief == null) return
    Column {
        GroupHeading("Today")
        if (brief != null) {
            ItemRow("Morning brief", brief.onOpen, RowLead.Time(""), line = brief.meta.ifEmpty { null })
        }
        lists.today.forEach { key(it.row.table, it.row.key) { row(it) } }
    }
}

private class BriefRow(val meta: String, val onOpen: () -> Unit)

private fun liveBrief(st: CodexState, b: Row, now: Long) = liveMorning(
    parseMorningRows(b.str("rows")),
    st.items.filter { it.profile == b.profile }.map { LiveItem(it.id, it.status, it.deleted) },
    st.meetings.filter { it.profile == b.profile }.map { LiveMeeting(it.id, it.startsAt, it.endsAt, it.deleted) },
    now,
)

// The morning briefs in a sheet (web MorningSheet): each a live headline, the text stored at brief time as a muted
// line, then one "Topic: status" line each without ended meetings and done tasks; a task opens on tap.
@Composable
private fun MorningSheet(st: CodexState, briefs: List<Row>, profile: String?, now: Long, onDismiss: () -> Unit) {
    Sheet(onDismiss, "Morning brief") {
        for (b in briefs) {
            val live = liveBrief(st, b, now)
            Column(Modifier.padding(bottom = Tokens.sp8)) {
                val where = if (b.profile == "work") "Work" else "Personal"
                Text((if (profile == null) "$where · " else "") + live.headline, style = Type.headline, color = av.fg)
                b.text?.takeIf { it.isNotEmpty() }?.let { t ->
                    Text(
                        (b.long("to_at")?.let { "At ${clock(it)}: " } ?: "") + t,
                        style = Type.footnote,
                        color = av.fgMuted,
                        modifier = Modifier.padding(top = Tokens.sp2)
                    )
                }
                MorningLines(live.rows)
            }
        }
    }
}

@Composable
private fun MorningLines(rows: List<MorningRow>) {
    Column {
        for (l in morningLines(rows)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = av.fg, fontWeight = FontWeight.SemiBold)) { append("${l.label}: ") }
                    append(l.text)
                },
                style = Type.subheadline,
                color = av.fgMuted,
                modifier = Modifier.padding(top = Tokens.sp2),
            )
        }
        for ((section, label) in TASK_SECTIONS) TaskLines(label, taskRows(rows, section))
    }
}

@Composable
private fun TaskLines(label: String, list: List<TaskRow>) {
    if (list.isEmpty()) return
    Column {
        Text(
            "$label:",
            style = Type.subheadline,
            color = av.fg,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(top = Tokens.sp2)
        )
        for (c in list) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = av.fg)) { append(c.title) }
                    if (c.meta.isNotEmpty()) append(" (${c.meta})")
                },
                style = Type.subheadline,
                color = av.fgMuted,
                modifier = Modifier.fillMaxWidth().padding(top = Tokens.sp2),
            )
        }
    }
}
