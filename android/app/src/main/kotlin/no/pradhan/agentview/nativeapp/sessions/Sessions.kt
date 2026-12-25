package no.pradhan.agentview.nativeapp.sessions

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadBin
import no.pradhan.agentview.nativeapp.app.hub.markRead
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.menu.NoMac
import no.pradhan.agentview.nativeapp.app.menu.openMenu
import no.pradhan.agentview.nativeapp.chat.chats.rememberAskReady
import no.pradhan.agentview.nativeapp.ops.rememberNearLimit
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FoldHeading
import no.pradhan.agentview.nativeapp.ui.FoldedRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.linkColor
import no.pradhan.agentview.nativeapp.ui.linkDown
import no.pradhan.agentview.nativeapp.ui.linkedRow
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.stateLine

// Sessions: the chats by project. The project that needs you is first, with the two answers of the chat that waits
// longest, then those at work. A project where nothing happens is one line.
@Composable
fun SessionsScreen(hub: Hub, onOpen: () -> Unit, onUsage: () -> Unit, modifier: Modifier = Modifier) {
    val dialogs = remember { SessionDialogs() }
    var searching by rememberSaveable { mutableStateOf(false) }
    val rows = rememberSessionRows(hub, dialogs, onOpen)
    val offline by hub.shell.offline.collectAsStateWithLifecycle()
    val beside by hub.shell.chatShows.collectAsStateWithLifecycle()
    // Beside a chat the line over the whole window says it.
    val noMac = @Composable { if (offline && !beside) NoMac("You can read the chats saved here", hub::retry) }
    LaunchedEffect(Unit) {
        hub.refreshWorkspace()
        hub.loadBin()
    }
    Column(modifier.fillMaxSize()) {
        if (searching) {
            BackHandler { searching = false }
            noMac()
            SessionSearch(rows) { searching = false }
        } else {
            PageHeader("Sessions", onMenu = hub::openMenu) {
                IconBtn("search", "Search", { searching = true })
                if (!hub.readOnly) IconBtn("mic", "Ask by voice", { hub.voiceRequest.tryEmit(Unit) })
                IconBtn("add", "New chat", { dialogs.shown = SessionDialog.New(null) })
            }
            noMac()
            SessionsBody(rows, offline, onUsage, Modifier.weight(1f))
        }
    }
    ShownDialog(rows)
}

@Composable
private fun SessionsBody(rows: SessionRows, offline: Boolean, onUsage: () -> Unit, modifier: Modifier = Modifier) {
    val hub = rows.hub
    val read by hub.chatsRead.collectAsStateWithLifecycle()
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val refresh: () -> Unit = {
        scope.launch {
            refreshing = true
            hub.loadBin()
            hub.refreshWorkspace(force = true)?.join()
            refreshing = false
        }
    }
    val shown = rememberShown(rows)
    PullToRefresh(refreshing, refresh, modifier) {
        when {
            shown.projects.isNotEmpty() -> Projects(rows, shown, onUsage)
            offline -> OfflineChats(rows)
            read -> Projects(rows, shown, onUsage)
            else -> Loading("Loading sessions…")
        }
    }
}

// What the page shows. The projects and their quiet chats keep the order they had when the page opened, and a project
// that was at work since then stays open.
private class Shown(val groups: SessionGroups, val projects: List<ProjectGroup>, val open: Set<String>)

private class Held(var rows: List<String> = emptyList(), var projects: List<String> = emptyList()) {
    val open = mutableSetOf<String>()
}

// The saved chats come after the open ones, so the order is taken again with them.
@Composable
private fun rememberShown(rows: SessionRows): Shown {
    val held = remember(rows.ws.saved.isEmpty()) { Held() }
    return remember(rows.live, rows.ws, held) {
        val groups = sessionGroups(rows.live, rows.ws, held.rows)
        val projects = projectGroups(groups, rows.ws.repos, held.projects)
        held.rows = groups.earlier.map { it.heldKey }
        if (held.projects.isEmpty()) projects.take(OPEN_PROJECTS).mapTo(held.open) { it.key }
        held.projects = projects.map { it.key }
        projects.filter { it.busy }.mapTo(held.open) { it.key }
        Shown(groups, projects, held.open.toSet())
    }
}

@Composable
private fun Projects(rows: SessionRows, shown: Shown, onUsage: () -> Unit) {
    val near = rememberNearLimit(rows.hub)
    // What you folded or opened yourself, and the projects with every chat on show.
    var folds by rememberSaveable { mutableStateOf(mapOf<String, Boolean>()) }
    var full by rememberSaveable { mutableStateOf(listOf<String>()) }
    val first = shown.groups.needs.firstOrNull { it.state == ChatState.Needs }?.key
    val isOpen = { p: ProjectGroup -> folds[p.key] ?: (p.key in shown.open) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        item(key = "counts") { Counts(shown.groups, near, onUsage) }
        if (shown.projects.isEmpty()) item(key = "empty") { NoChats(rows) }
        for (p in shown.projects) {
            if (isOpen(p)) {
                item(key = "p-${p.key}") { Heading(rows, p) { folds = folds + (p.key to false) } }
                chats(rows, p, first, whole = p.key in full) { full = full + p.key }
            } else {
                item(key = "p-${p.key}") { FoldedRow(p.name, foldedNote(p), { folds = folds + (p.key to true) }) }
            }
        }
    }
}

// The chats of an open project, each with its builds under it, joined to it by a line.
private fun LazyListScope.chats(
    rows: SessionRows,
    p: ProjectGroup,
    first: String?,
    whole: Boolean,
    onMore: () -> Unit
) {
    val n = if (whole) p.rows.size else minOf(p.first, p.rows.size)
    for (e in p.rows.take(n)) {
        item(key = e.key) {
            val link = if (e.builds.isEmpty()) Modifier else Modifier.linkDown(linkColor(), ring = e.state != null)
            AskRow(rows, e, p.key, first, link)
        }
        itemsIndexed(e.builds, key = { _, b -> b.key }) { i, b ->
            AskRow(rows, b, p.key, first, Modifier.linkedRow(linkColor(), last = i == e.builds.lastIndex))
        }
    }
    val rest = p.rows.size - n
    if (rest > 0) item(key = "more-${p.key}") { MoreRow("Show $rest more", onMore) }
}

// How many chats need you, work and are ready, and the fullest limit when it is near. A tap opens Usage.
@Composable
private fun Counts(groups: SessionGroups, near: String?, onUsage: () -> Unit) {
    val parts = countsLine(groups)
    if (parts.isEmpty() && near == null) return
    val tap = if (near == null) Modifier else Modifier.clickable(onClickLabel = "Usage", onClick = onUsage)
    Text(
        countsText(parts, near, av.needsYou),
        Modifier.fillMaxWidth().then(tap).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        style = Type.meta,
        color = av.fgMuted,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

private fun countsText(parts: List<Pair<ChatState, String>>, near: String?, needs: Color) = buildAnnotatedString {
    parts.forEachIndexed { i, (state, words) ->
        if (i > 0) append(" · ")
        if (state == ChatState.Needs) withStyle(SpanStyle(color = needs)) { append(words) } else append(words)
    }
    if (near != null) append(if (parts.isEmpty()) near else " · $near")
}

@Composable
private fun Heading(rows: SessionRows, p: ProjectGroup, onFold: () -> Unit) {
    val hub = rows.hub
    val add = { rows.dialogs.shown = SessionDialog.New(p.key) }
    val read = p.ready.filter { it.state == ChatState.Done }.mapNotNull { it.sessionId }
    val mark = RowSwipe("Mark all read", "check-all") { hub.markRead(read) }
    val hold = if (read.isEmpty()) emptyList() else listOf(mark)
    FoldHeading(p.name, onFold, "New chat in ${p.name}", add.takeIf { !hub.readOnly }, hold = hold)
}

@Composable
private fun foldedNote(p: ProjectGroup): CharSequence {
    val age = rowAge(p.at, System.currentTimeMillis())
    val word = when {
        p.needs -> "Needs you" to av.needsYou
        p.works -> "Working" to av.agent
        p.ready.isNotEmpty() -> "${p.ready.size} ready" to av.ok
        else -> return age
    }
    return stateLine(word.first, word.second, age)
}

@Composable
private fun NoChats(rows: SessionRows) = EmptyState(
    "No chats yet",
    "Chats with your coding agents show here, by project",
    icon = "comment-discussion",
    small = false
) {
    Button("New chat", { rows.dialogs.shown = SessionDialog.New(null) }, variant = ButtonVariant.Filled)
}

// A chat of a project. The one that waits longest also shows what it wants to run, and has its two answers when it is
// a permission; the chat has the rest.
@Composable
private fun AskRow(
    rows: SessionRows,
    e: SessionEntry,
    project: String,
    first: String?,
    modifier: Modifier = Modifier
) = Column(modifier) {
    rows.ProjectRow(e, project)
    if (e.state == ChatState.Later && !rows.hub.readOnly) return@Column AnswerNow { rows.answerNow(e) }
    if (e.key != first) return@Column
    val readOnly = rows.hub.readOnly
    val ask = remember(e.chat.id, e.chat.request, readOnly) { e.chat.rowAsk(readOnly) } ?: return@Column
    if (!ask.subject.isNullOrEmpty()) {
        val text = Modifier.fillMaxWidth().clickable(onClickLabel = "Open the chat") { rows.open(e) }
            .padding(start = Tokens.ringText, end = Tokens.listPad, bottom = Tokens.sp6)
        Text(ask.subject, text, style = Type.meta, color = av.fg)
    }
    key(ask.id) { AskButtons(rows.hub, ask) { rows.open(e) } }
}

// Under one you put off: opens the chat with its card.
@Composable
private fun AnswerNow(onClick: () -> Unit) =
    Button("Answer now", onClick, Modifier.padding(start = Tokens.ringText, bottom = Tokens.sp6), size = ButtonSize.Sm)

@Composable
private fun AskButtons(hub: Hub, ask: RowAsk, onOpen: () -> Unit) {
    val pad = Modifier.padding(start = Tokens.ringText - Tokens.listPad, bottom = Tokens.sp6)
    ButtonRow(pad.noTaps(!rememberAskReady())) {
        Button("Deny", { hub.answerAsk(ask, false) }, Modifier.weight(1f))
        val yes = if (ask.allow) ({ hub.answerAsk(ask, true) }) else onOpen
        Button(if (ask.allow) "Allow" else "Open", yes, Modifier.weight(1f), variant = ButtonVariant.Filled)
    }
}

// Without the server: the chats this phone keeps a copy of.
@Composable
private fun OfflineChats(rows: SessionRows) {
    val saved = remember { rows.hub.savedChats() }
    if (saved.isEmpty()) return EmptyState("Waiting for the server", icon = "plug", small = false)
    LazyColumn(Modifier.fillMaxSize()) {
        item(key = "saved") { GroupHeading("Saved on this phone") }
        items(saved, key = { it.first }) { (id, title) ->
            ItemRow(title.ifBlank { UNTITLED }, {
                rows.hub.open(id)
                rows.onOpen()
            }, RowLead.Blank)
        }
    }
}

// How many projects are open at first when nothing works.
private const val OPEN_PROJECTS = 2
