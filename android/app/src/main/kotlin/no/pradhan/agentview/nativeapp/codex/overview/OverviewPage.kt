package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.update
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.chat.composer.AttachButton
import no.pradhan.agentview.nativeapp.chat.composer.appendWord
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DEFAULT_RECIPES
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.matchRecipes
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.isLive
import no.pradhan.agentview.nativeapp.codex.meetings.joinMinutes
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.waitingRows
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun AskBar(hub: Hub, st: CodexState, profile: String?) {
    val text by hub.codexDraft.collectAsStateWithLifecycle()
    val uploading by hub.codexUploads.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val guess = profile ?: picked ?: remember(text, st.meetings) { guessProfile(text, st.meetings, hub.codexProfile) }
    val send = {
        val q = text.trim()
        if (q.isNotEmpty() && uploading == 0) {
            val p = guess
            picked = null
            hub.askCodex(askIn(st, q, p), p)
            hub.setCodexDraft("")
        }
    }
    val recipes = remember(text) { matchRecipes(DEFAULT_RECIPES, text) }
    Column {
        if (profile == null && text.isNotBlank()) {
            Row(Modifier.padding(start = Tokens.listPad, top = Tokens.sp4)) {
                Chip(profileLabel(guess), {
                    picked = if (guess == WORK) PERSONAL else WORK
                }, tone = if (guess == WORK) ChipTone.Work else ChipTone.Personal)
            }
        }
        if (recipes.isNotEmpty()) {
            Group {
                recipes.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    ListRow(r.title, onClick = { hub.setCodexDraft(r.text) })
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AttachButton(hub, { n ->
                hub.codexUploads.update {
                    it + n
                }
            }, choose = false) { mark -> hub.setCodexDraft(appendWord(hub.codexDraft.value, "$mark ")) }
            TextField(
                text,
                hub::setCodexDraft,
                Modifier.weight(1f),
                placeholder = if (uploading > 0) "Uploading image…" else "Ask Codex or type /",
                singleLine = true,
                pill = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { send() })
            )
            val dictation = remember { Dictation() }
            VoiceButton({ spoken, final ->
                dictation.apply(text, text.length, spoken, final)?.let {
                    hub.setCodexDraft(it.first)
                }
            }, { hub.notify(it) })
            IconBtn("send", "Send", {
                send()
            }, enabled = text.isNotBlank() && uploading == 0, on = text.isNotBlank() && uploading == 0)
        }
    }
}

private class HomeData(
    val s: Split,
    val today: Today,
    val asks: Cut<Row>,
    val undated: Cut<Row>
) {
    val empty get() = asks.rows.isEmpty() && today.entries.isEmpty() && undated.rows.isEmpty()
}

@Composable
private fun rememberHomeData(st: CodexState, profile: String?, now: Long, brief: Boolean): HomeData {
    val minute = now / MINUTE_MS
    val s = remember(st.items, profile, minute) { split(st.items, profile, now) }
    val mt = remember(st.meetings, profile, minute) { meetingsOf(st.meetings, profile, now) }
    val today = remember(s, mt, brief) {
        overviewToday(s, listOfNotNull(mt.next).filter { it !in mt.today } + mt.today, now, brief)
    }
    val asks = remember(st.items, profile, minute) { homeAsks(st.items, profile, now) }
    val undated = remember(st.items, profile) { homeUndated(st.items, profile) }
    return HomeData(s, today, asks, undated)
}

@Composable
private fun rememberWaitingChats(hub: Hub): List<LiveChat> {
    val live by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    return remember(live, ws) { waitingRows(live, ws, "") }
}

private const val MORNING_READ = "morning:read"

// Where a tap on Home leads. onTasks takes the Tasks group to scroll to.
class HomeLinks(
    val onOpen: (Row) -> Unit,
    val onMeeting: (Row) -> Unit,
    val onTasks: (String?) -> Unit,
    val onRoute: (String) -> Unit
)

// Home is the inbox: chats that wait on you, asks from people, today with the unread morning brief first, then the
// tasks without a date. Everything scrolls, the status line too.
@Composable
fun OverviewPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    links: HomeLinks
) {
    var read by remember { mutableStateOf(hub.prefs.getStringSet(MORNING_READ, emptySet()).orEmpty()) }
    val mornings = remember(st.briefs, profile, now / MINUTE_MS) { morningBriefs(st.briefs, profile, now) }
    val unread = mornings.filter { it.key !in read }
    var reading by remember { mutableStateOf<List<Row>?>(null) }
    val d = rememberHomeData(st, profile, now, unread.isNotEmpty())
    val chats = rememberWaitingChats(hub)
    val brief = unread.firstOrNull()?.let { b ->
        BriefRow(liveBrief(st, b, now).headline) {
            reading = unread
            read = (read.filter { k -> mornings.any { it.key == k } } + unread.map { it.key }).toSet()
            hub.prefs.edit().putStringSet(MORNING_READ, read).apply()
        }
    }
    LazyColumn(Modifier.fillMaxSize()) {
        item(key = "status") { StatusLine(hub, st, now, { links.onTasks(null) }, links.onRoute) }
        waitingSection(hub, chats, now)
        askSection(d.asks, now, actions, links)
        todaySection(d, now, actions, brief, links)
        undatedSection(d.undated, now, actions, links)
        if (chats.isEmpty() && d.empty) {
            item(key = "nothing") { EmptyState("Nothing needs you") }
        }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp20)) }
    }
    reading?.let { MorningSheet(st, it, profile, now) { reading = null } }
}

private fun LazyListScope.waitingSection(hub: Hub, chats: List<LiveChat>, now: Long) {
    if (chats.isEmpty()) return
    val shown = cut(chats, CHATS_SHOWN)
    item(key = "chats") {
        SectionHeader("Chats waiting on you", if (shown.more > 0) chats.size.toString() else null)
    }
    items(shown.rows, key = { "chat:${it.id}" }) { c ->
        WaitingChatRow(c, now) { hub.link.value = DeepLink(chat = c.id) }
    }
}

private fun LazyListScope.askSection(asks: Cut<Row>, now: Long, actions: TaskActions, links: HomeLinks) {
    if (asks.rows.isEmpty()) return
    item(key = "asks") { SectionHeader("Asks from people") }
    items(asks.rows, key = { "ask:${it.key}" }) { r -> AskRow(r, now, actions) { links.onOpen(r) } }
    if (asks.more > 0) item(key = "asks:more") { MoreLine("${asks.more} more in Tasks") { links.onTasks(null) } }
}

private fun LazyListScope.undatedSection(rows: Cut<Row>, now: Long, actions: TaskActions, links: HomeLinks) {
    if (rows.rows.isEmpty()) return
    item(key = "undated") { SectionHeader("No date") }
    items(rows.rows, key = { "undated:${it.key}" }) { r ->
        TaskRowView(r, now, actions, dense = true) { links.onOpen(r) }
    }
    if (rows.more > 0) item(key = "undated:more") { MoreLine("${rows.more} more in Tasks") { links.onTasks("nodate") } }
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
                MorningLines(st, b, live.rows)
            }
        }
    }
}

@Composable
private fun MorningLines(st: CodexState, b: Row, rows: List<MorningRow>) {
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
        for ((section, label) in TASK_SECTIONS) TaskLines(st, b, label, taskRows(rows, section))
    }
}

@Composable
private fun TaskLines(st: CodexState, b: Row, label: String, list: List<TaskRow>) {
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
            val task = st.items.any { it.profile == b.profile && it.id == c.item }
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = if (task) av.accent else av.fg)) { append(c.title) }
                    if (c.meta.isNotEmpty()) append(" (${c.meta})")
                },
                style = Type.subheadline,
                color = av.fgMuted,
                modifier = Modifier.fillMaxWidth().padding(top = Tokens.sp2),
            )
        }
    }
}

private fun LazyListScope.todaySection(
    d: HomeData,
    now: Long,
    actions: TaskActions,
    brief: BriefRow?,
    links: HomeLinks
) {
    val entries = d.today.entries
    if (entries.isEmpty()) return
    val done = todayDone(d.s, now)
    val folded = entries.firstOrNull { it.kind == "fold" }?.keys?.mapNotNull { d.today.rows[it] }
    item(key = "today") {
        val head: (@Composable RowScope.() -> Unit)? =
            if (done == null && folded == null) null else { { TodayHead(folded, done, actions) } }
        SectionHeader("Today", action = head)
    }
    item(key = "today:rows") {
        Column {
            entries.forEach { x ->
                val row = x.key?.let { d.today.rows[it] }
                when {
                    x.kind == "brief" -> brief?.let { BriefListRow(it) }
                    x.kind == "fold" -> OverdueFoldRow(x.keys.size) { links.onTasks(null) }
                    x.kind == "more" -> MoreLine("${x.count} more in Tasks") { links.onTasks(null) }
                    row == null -> {}
                    x.kind == "meeting" -> MeetingRow(row, now) { links.onMeeting(row) }
                    else -> TaskRowView(row, now, actions, todayLate = x.kind == "late", dense = true) {
                        links.onOpen(row)
                    }
                }
            }
        }
    }
}

@Composable
private fun TodayHead(folded: List<Row>?, done: String?, actions: TaskActions) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (folded != null) {
            Button("Move ${folded.size} overdue to today", {
                actions.moveToToday(folded)
            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        }
        if (done != null) Badge(done, BadgeTone.Quiet)
    }
}

@Composable
private fun BriefListRow(b: BriefRow) = ListRow(
    "Morning brief",
    b.meta.ifEmpty { null },
    leading = { AvIcon("note") },
    dense = true,
    onClick = b.onOpen
)

@Composable
private fun MeetingRow(m: Row, now: Long, onClick: () -> Unit) {
    val live = isLive(m, now)
    val soon = joinMinutes(m, now)
    val link = safeHref(m.str("calendar_url"))
    val uri = LocalUriHandler.current
    val meta = if (soon != null) "Starts in $soon min" else clock(m.startsAt!!)
    ListRow(
        meetingTitle(m),
        meta,
        leading = { AvIcon("calendar") },
        clamp = ROW_TITLE_LINES,
        dense = true,
        onClick = onClick,
        trailing = {
            if (live) Badge("Live", BadgeTone.Running)
            if (link != null && (live || soon != null)) {
                Button("Join", {
                    uri.openUri(link)
                }, icon = "device-camera-video", variant = ButtonVariant.Filled, size = ButtonSize.Sm)
            }
        }
    )
}

@Composable
private fun OverdueFoldRow(count: Int, onClick: () -> Unit) = ListRow(
    "$count overdue",
    "Open Tasks to go through them",
    leading = { AvIcon("warning", tint = av.err) },
    dense = true,
    onClick = onClick
)
