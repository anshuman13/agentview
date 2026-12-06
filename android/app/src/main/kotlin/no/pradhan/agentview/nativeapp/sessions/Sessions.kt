package no.pradhan.agentview.nativeapp.sessions

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deleteFromBin
import no.pradhan.agentview.nativeapp.app.hub.emptyBin
import no.pradhan.agentview.nativeapp.app.hub.loadBin
import no.pradhan.agentview.nativeapp.app.hub.markRead
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.restoreFromBin
import no.pradhan.agentview.nativeapp.app.hub.searchMessages
import no.pradhan.agentview.nativeapp.app.hub.setChatSegment
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.chat.RepoChoice
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.chat.messageMeta
import no.pradhan.agentview.nativeapp.chat.messageQuery
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ops.AccountUsageRow
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Fab
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.isoMillis
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun SessionsScreen(hub: Hub, onOpen: () -> Unit, onUsage: () -> Unit) {
    val live by hub.store.state.select { it.live }
    val sessionCwd by hub.store.state.select { it.session?.cwd }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val filters = rememberSessionsFilters()
    var newChat by remember { mutableStateOf<RepoChoice?>(null) }
    val dialogs = remember { SessionDialogs() }
    LaunchedEffect(Unit) {
        hub.refreshWorkspace()
        hub.loadBin()
    }
    val hits = rememberMessageHits(hub, filters.filter)
    val rows = rememberChatRows(hub, dialogs, onOpen)
    // Every folder unfiltered, only for a repo page or the New chat sheet: the list groups its own.
    val segment by hub.chatSegment.collectAsStateWithLifecycle()
    val everyGroup = remember(live, ws) { groupByRepo(live, ws) }
    var taken by remember(
        filters.filter,
        segment,
        filters.status,
        ws.saved.isEmpty()
    ) { mutableStateOf(holdOrder(everyGroup)) }
    val held = taken.extend(everyGroup)
    if (held !== taken) taken = held
    val unfiltered = if (filters.repoKey != null || newChat != null) {
        remember(
            live,
            ws,
            held
        ) { groupByRepo(live, ws, held = held) }
    } else {
        emptyList()
    }
    val repo = filters.repoKey?.let { k -> unfiltered.firstOrNull { it.key == k } }

    if (repo != null) {
        RepoSessions(repo, rows, filters) { newChat = it }
    } else {
        AllSessions(rows, filters, hits, held, onUsage) { newChat = it }
    }

    newChat?.let { choice ->
        val (here, choices) = newChatChoices(unfiltered, ws, sessionCwd)
        NewChatSheet(hub, choice.key, choices, onDismiss = { newChat = null }, initial = here)
    }
    dialogs.Show(hub)
}

private class SessionsFilters(
    private val text: MutableState<String>,
    private val statusState: MutableState<StatusFilter>,
    private val repo: MutableState<String?>
) {
    var filter by text
    var status by statusState
    var repoKey by repo
    val byStatus get() = status != StatusFilter.All
}

@Composable
private fun rememberSessionsFilters() = SessionsFilters(
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf(StatusFilter.All) },
    rememberSaveable { mutableStateOf<String?>(null) },
)

@Composable
private fun rememberMessageHits(hub: Hub, filter: String): List<MessageHit> {
    var hits by remember { mutableStateOf(emptyList<MessageHit>()) }
    LaunchedEffect(filter) {
        val q = messageQuery(filter)
        if (q == null) {
            hits = emptyList()
            return@LaunchedEffect
        }
        delay(SEARCH_DEBOUNCE_MS)
        hits = runCatching { hub.searchMessages(q) }.getOrDefault(emptyList())
    }
    return hits
}

@Composable
private fun ChipRow(content: @Composable () -> Unit) {
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp3),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
    ) { content() }
}

// Status chips with a count above zero; tapping the chosen one again shows all.
@Composable
private fun StatusChips(of: List<RepoGroup>, rows: ChatRows, filters: SessionsFilters) {
    val status = filters.status
    StatusFilter.entries.filter { it != StatusFilter.All }.forEach { f ->
        val n = statusCount(of, f, rows.saved, rows.seen, rows.live)
        if (n > 0 || status == f) {
            Chip(
                "${f.label} $n",
                { filters.status = if (status == f) StatusFilter.All else f },
                on = status == f
            )
        }
    }
    // Slack's mark all read, while the Done chip is on.
    if (status == StatusFilter.Done) {
        val done = doneChats(of.flatMap { it.open }, of.flatMap { it.recent }, rows.seen, rows.saved)
        if (done.isNotEmpty()) Chip("Mark all read", { rows.hub.markRead(done) })
    }
}

@Composable
private fun RepoSessions(repo: RepoGroup, rows: ChatRows, filters: SessionsFilters, onNewChat: (RepoChoice) -> Unit) {
    val status = filters.status
    BackHandler { filters.repoKey = null }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            PageHeader(repo.name, onBack = { filters.repoKey = null })
            ChipRow { StatusChips(listOf(repo), rows, filters) }
            val items = repo.items().map {
                it.copy(
                    repo = null
                )
            }.filter { status.matches(it.state(rows.saved, rows.seen, rows.live)) }
            if (items.isEmpty()) {
                EmptyState(
                    if (filters.byStatus) {
                        "No ${status.label.lowercase()} chats in ${repo.name}"
                    } else {
                        "No chats in ${repo.name} yet"
                    },
                    icon = "comment-discussion",
                    small = false,
                    action = {
                        Button(
                            "New chat",
                            { onNewChat(RepoChoice(repo.key, repo.name)) },
                            variant = ButtonVariant.Tinted,
                            icon = "add"
                        )
                    }
                )
            } else {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(top = Tokens.sp3, bottom = Tokens.fabClear)
                ) {
                    lazyGroup(items, { "c-${it.key}" }) { rows.Row(it) }
                }
            }
        }
        Fab(
            "add",
            "New chat in ${repo.name}",
            { onNewChat(RepoChoice(repo.key, repo.name)) },
            Modifier.align(Alignment.BottomEnd).padding(Tokens.listPad)
        )
    }
}

@Composable
private fun AllSessions(
    rows: ChatRows,
    filters: SessionsFilters,
    hits: List<MessageHit>,
    held: HeldOrder,
    onUsage: () -> Unit,
    onNewChat: (RepoChoice) -> Unit
) {
    val hub = rows.hub
    val live = rows.live
    val ws = rows.ws
    val connected by hub.connected.collectAsStateWithLifecycle()
    val segment by hub.chatSegment.collectAsStateWithLifecycle()
    val filter = filters.filter
    val all = remember(live, ws, filter, held) { groupByRepo(live, ws, filter, held) }
    val groups = remember(all, segment) { all.filter { segmentOf(it.key) == segment } }
    val pinned = remember(live, ws, filter) { pinnedRows(live, ws, filter) }
    val sections = remember(live, ws, filter) { sectionRows(live, ws, filter) }
    val waiting = remember(live, ws, filter) { waitingRows(live, ws, filter) }
    val pins = remember(ws.pins, ws.saved) {
        rowPins(ws, rows.saved).toSet() + ws.saved.filter { it.section != null }.map { it.sessionId }
    }
    val projects = remember(groups, pins, held, rows.saved) { projectGroups(groups, pins, rows.saved, held) }
    val waitingForServer = !connected && live.isEmpty() && ws.saved.isEmpty() && ws.repos.isEmpty()
    val done = remember(live, ws, segment) {
        val mine = groupByRepo(live, ws).filter { segmentOf(it.key) == segment }
        doneChats(mine.flatMap { it.open }, mine.flatMap { it.recent }, rows.seen, rows.saved)
    }
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val refresh = {
        scope.launch {
            refreshing = true
            hub.loadBin()
            hub.refreshWorkspace(
                force = true
            )?.join()
            refreshing = false
        }
        Unit
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            PageHeader("Sessions") {
                IconBtn("mic", "Ask by voice", { hub.voiceRequest.tryEmit(Unit) })
                MoreButton { close ->
                    if (done.isNotEmpty()) {
                        MenuItem("Mark all read", "check-all", {
                            close()
                            hub.markRead(done)
                        })
                    }
                    MenuItem("Refresh", "refresh", {
                        close()
                        refresh()
                    })
                }
            }
            SearchField(filter, { filters.filter = it }, "Search repos and sessions")
            ChipRow {
                listOf(WORK, PERSONAL).forEach { k ->
                    Chip(
                        "${profileLabel(k)} ${all.count { segmentOf(it.key) == k }}",
                        { hub.setChatSegment(k) },
                        on = segment == k,
                        tone = if (k == WORK) ChipTone.Work else ChipTone.Personal
                    )
                }
            }
            PullToRefresh(refreshing, { refresh() }, Modifier.weight(1f)) {
                when {
                    waitingForServer -> OfflineSessions(rows)
                    else -> {
                        SessionsList(rows, filters, projects, pinned, sections, waiting, hits, onNewChat) {
                            if (filter.isBlank()) {
                                AccountUsageRow(hub, onUsage)
                                ResumeRow(rows)
                            }
                        }
                    }
                }
            }
        }
        if (!waitingForServer) {
            Fab(
                "add",
                "New chat",
                { onNewChat(RepoChoice(null, "")) },
                Modifier.align(Alignment.BottomEnd).padding(Tokens.listPad)
            )
        }
    }
}

@Composable
private fun OfflineSessions(rows: ChatRows) {
    val hub = rows.hub
    val offline = remember { hub.savedChats() }
    if (offline.isEmpty()) {
        EmptyState("Waiting for the server", "Check the Mac address", icon = "plug", small = false)
    } else {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.fabClear)) {
            item(key = "saved-head") { SectionHeader("Saved on this phone", offline.size.toString(), caps = true) }
            lazyGroup(offline, { "sv-${it.first}" }) { c ->
                ListRow(c.second.ifBlank { "Untitled" }, "Offline", onClick = {
                    hub.open(c.first)
                    rows.onOpen()
                })
            }
        }
    }
}

@Composable
private fun SessionsList(
    rows: ChatRows,
    filters: SessionsFilters,
    projects: List<Pair<RepoGroup, List<ChatItem>>>,
    pinned: List<ChatItem>,
    sections: List<Pair<String, List<ChatItem>>>,
    waiting: List<LiveChat>,
    hits: List<MessageHit>,
    onNewChat: (RepoChoice) -> Unit,
    head: @Composable () -> Unit
) {
    val filter = filters.filter
    val segment by rows.hub.chatSegment.collectAsStateWithLifecycle()
    val none = projects.isEmpty() && pinned.isEmpty() && waiting.isEmpty() && hits.isEmpty()
    val empty = emptyText(none, filter, segment)
    // Groups the user opened or closed against their default (open unless idle for 2 days).
    var flipped by rememberSaveable { mutableStateOf(listOf<String>()) }
    val now = System.currentTimeMillis()
    val bin by rows.hub.bin.collectAsStateWithLifecycle()
    var binOpen by remember { mutableStateOf(false) }
    var emptying by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<BinnedSession?>(null) }
    val searching = filter.isNotBlank()
    LaunchedEffect(searching) { binOpen = false }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.fabClear)) {
        item(key = "head") { head() }
        if (empty != null) {
            item(key = "empty") {
                if (filter.isNotBlank()) {
                    EmptyState(empty, icon = "search", small = false)
                } else {
                    EmptyState(empty, "Chats you start show here", icon = "comment-discussion", small = false)
                }
            }
        }
        if (waiting.isNotEmpty()) {
            item(key = "needs-head") {
                SectionHeader("Needs you", waiting.size.toString(), color = av.warn, caps = true)
            }
            lazyGroup(
                waiting,
                { "needs-${it.id}" }
            ) { rows.LiveRow(it) }
        }
        if (pinned.isNotEmpty()) {
            item(key = "pinned-head") { SectionHeader("Pinned", pinned.size.toString(), caps = true) }
            lazyGroup(pinned, { "pin-${it.key}" }) { rows.Row(it) }
        }
        for ((name, items) in sections) {
            item(key = "sec-head-$name") { SectionHeader(name, items.size.toString(), caps = true) }
            lazyGroup(items, { "sec-$name-${it.key}" }) { rows.Row(it) }
        }
        for ((g, items) in projects) {
            val open = searching || groupIdle(g.open.size, g.last, now) == (g.key in flipped)
            val shown = if (!open) emptyList() else if (searching) items else items.take(GROUP_SHOWN)
            projectGroup(rows, ProjectView(g, open, shown, items.size), {
                flipped = if (g.key in flipped) flipped - g.key else flipped + g.key
            }, { filters.repoKey = g.key }) { onNewChat(RepoChoice(g.key, g.name)) }
        }
        if (hits.isNotEmpty()) messageHits(rows, hits, filter)
        binRows(rows, bin, filter, binOpen, { binOpen = !binOpen }, { emptying = true }) { deleting = it }
    }
    if (emptying) {
        ConfirmDialog(
            "Empty the bin?",
            "${plural(bin.size, "chat")}\n\nThe transcripts are removed permanently.",
            "Empty bin",
            {
                emptying = false
                rows.hub.emptyBin()
            },
            onDismiss = { emptying = false }
        )
    }
    deleting?.let { b ->
        ConfirmDialog(
            "Delete this chat?",
            "${b.title.ifBlank { UNTITLED }}\n\nThe transcript is removed permanently.",
            "Delete",
            {
                deleting = null
                rows.hub.deleteFromBin(b.sessionId)
            },
            onDismiss = { deleting = null }
        )
    }
}

// One project (web RepoGroupView): its name with New chat, then while open its 5 newest chats and "Show all N",
// which opens the project's page; while searching every match shows.
private class ProjectView(val g: RepoGroup, val open: Boolean, val shown: List<ChatItem>, val total: Int)

private fun LazyListScope.projectGroup(
    rows: ChatRows,
    p: ProjectView,
    onToggle: () -> Unit,
    onAll: () -> Unit,
    onNew: () -> Unit
) {
    val g = p.g
    item(key = "g-${g.key}") {
        SectionHeader(
            g.name,
            if (g.missing) "Folder missing" else null,
            p.open,
            onToggle,
            icon = "folder",
            action = { IconBtn("add", "New chat in ${g.name}", onNew) }
        )
    }
    lazyGroup(p.shown, { "g-${g.key}-${it.key}" }) { rows.Row(it.copy(repo = null)) }
    if (p.open && p.shown.size < p.total) item(key = "g-${g.key}-all") { ShowAll(p.total, onAll) }
}

// The archived chats (web Bin.tsx), folded on every open of the page; while searching, only the matching ones behind
// "Show N in the bin".
private fun LazyListScope.binRows(
    rows: ChatRows,
    bin: List<BinnedSession>,
    filter: String,
    open: Boolean,
    onToggle: () -> Unit,
    onEmpty: () -> Unit,
    onDelete: (BinnedSession) -> Unit
) {
    val repo = { b: BinnedSession -> folderName(folderKey(b.cwd, rows.ws.repos, rows.ws.trees)) }
    val shown = binMatches(filter, bin, repo)
    if (shown.isEmpty()) return
    val hub = rows.hub
    if (filter.isNotBlank()) {
        item(key = "bin-head") {
            Group {
                ListRow(
                    binToggle(open, shown.size),
                    trailing = { Chevron() },
                    onClick = onToggle
                )
            }
        }
    } else {
        item(key = "bin-head") {
            SectionHeader(
                "Bin",
                null,
                open = open,
                onToggle = onToggle,
                caps = true,
                action = if (hub.readOnly) null else ({ IconBtn("trash", "Empty bin", onEmpty) })
            )
        }
    }
    if (open) {
        lazyGroup(shown, { "bin-${it.sessionId}" }) { b ->
            ListRow(
                b.title.ifBlank { UNTITLED },
                metaLine(repo(b), binLeft(b.deletedAt)),
                trailing = if (hub.readOnly) {
                    null
                } else {
                    (
                        {
                            IconBtn(
                                "discard",
                                "Restore chat",
                                { hub.restoreFromBin(b.sessionId) }
                            )
                        }
                        )
                },
                menu = if (hub.readOnly) {
                    null
                } else {
                    (
                        { dismiss ->
                            MenuItem("Restore", "discard", {
                                dismiss()
                                hub.restoreFromBin(b.sessionId)
                            })
                            MenuSeparator()
                            MenuItem("Delete for good", "trash", {
                                dismiss()
                                onDelete(b)
                            }, danger = true)
                        }
                        )
                },
            )
        }
    }
}

// One row per chat; a hit in a sub-chat opens its parent with that sub-chat expanded at the hit.
private fun LazyListScope.messageHits(rows: ChatRows, hits: List<MessageHit>, filter: String) {
    val chats = searchHitRows(hits)
    item(key = "msg-head") { SectionHeader("Messages", chats.size.toString(), caps = true) }
    val now = System.currentTimeMillis()
    lazyGroup(chats, { "msg-${it.session}" }) { r ->
        val h = r.hit
        val meta = messageMeta(h.copy(title = rows.saved[r.session]?.title?.ifBlank { null } ?: h.title), now)
        ListRow(
            boldMatches(h.text, filter),
            meta,
            onClick = {
                rows.openSaved(
                    r.session,
                    FindRequest(r.session, filter.trim(), isoMillis(h.at).takeIf { it > 0 }, r.sub)
                )
            }
        )
    }
}

private const val SEARCH_DEBOUNCE_MS = 400L

// The chat touched last, above the groups: title, project and age; a tap opens it.
@Composable
private fun ResumeRow(rows: ChatRows) {
    val chat = remember(rows.live, rows.ws.saved) { resumeChat(rows.live, rows.ws.saved) } ?: return
    val ws = rows.ws
    SectionHeader("Resume", caps = true)
    ListRow(
        chat.title.ifBlank { UNTITLED },
        folderName(folderKey(chat.cwd, ws.repos, ws.trees)),
        lines = 1,
        metaLines = 1,
        leading = { AvIcon("history", tint = av.fgMuted) },
        trailing = { RowAge(chat.at) },
        onClick = {
            val id = chat.liveId
            if (id != null) {
                rows.hub.open(id)
                rows.onOpen()
            } else {
                chat.sessionId?.let { rows.openSaved(it) }
            }
        }
    )
}

// The one line an empty list shows: no match while searching, else no chats in the profile yet.
private fun emptyText(none: Boolean, filter: String, segment: String): String? = when {
    !none -> null
    filter.isNotBlank() -> "No repo or chat matches"
    else -> "No ${profileLabel(segment).lowercase()} chats yet"
}
