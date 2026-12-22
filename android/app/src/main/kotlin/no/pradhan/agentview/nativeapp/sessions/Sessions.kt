package no.pradhan.agentview.nativeapp.sessions

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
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
import no.pradhan.agentview.nativeapp.chat.hitText
import no.pradhan.agentview.nativeapp.chat.messageMeta
import no.pradhan.agentview.nativeapp.chat.messageQuery
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.ops.AccountUsageRow
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Fab
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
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

    fun closeRepo() {
        repoKey = null
        status = StatusFilter.All
    }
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

// All, Needs you, Running and Done, each with the number of rows it opens.
@Composable
private fun StatusChips(chats: List<ChatItem>, rows: ChatRows, filters: SessionsFilters) {
    val states = remember(chats, rows) { chats.map { it.ownState(rows.saved, rows.seen, rows.live) } }
    ChipRow {
        StatusFilter.entries.forEach { f ->
            Chip("${f.label} ${states.count(f::matches)}", { filters.status = f }, on = filters.status == f)
        }
    }
}

private fun ChatRows.matching(chats: List<ChatItem>, status: StatusFilter) =
    chats.filter { status.matches(it.ownState(saved, seen, live)) }

// Slack's mark all read, in the page's menu.
@Composable
private fun MarkAllRead(hub: Hub, done: List<String>, close: () -> Unit) {
    if (done.isEmpty()) return
    MenuItem("Mark all read", "check-all", {
        close()
        hub.markRead(done)
    })
}

@Composable
private fun RepoSessions(repo: RepoGroup, rows: ChatRows, filters: SessionsFilters, onNewChat: (RepoChoice) -> Unit) {
    val status = filters.status
    val chats = remember(repo) { repo.items().map { it.copy(repo = null) } }
    val items = remember(chats, rows, status) { rows.matching(chats, status) }
    val done = remember(repo, rows) { doneChats(repo.open, repo.recent, rows.seen, rows.saved) }
    BackHandler { filters.closeRepo() }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            PageHeader(repo.name, onBack = { filters.closeRepo() }) {
                if (done.isNotEmpty()) MoreButton { close -> MarkAllRead(rows.hub, done, close) }
            }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.fabClear)) {
                item(key = "chips") { StatusChips(chats, rows, filters) }
                pickedRows(rows, items, noChats(status, " in ${repo.name}"))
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

// The parts of the list for a search, and the chats of the profile you have not read since they finished.
private class SessionsData(val sections: SessionSections, val done: List<String>)

@Composable
private fun rememberSessionsData(rows: ChatRows, filter: String, segment: String, held: HeldOrder): SessionsData {
    val live = rows.live
    val ws = rows.ws
    val groups = remember(live, ws, filter, held, segment) {
        groupByRepo(live, ws, filter, held).filter { segmentOf(it.key) == segment }
    }
    val pins = remember(ws.pins, ws.saved) {
        rowPins(ws, rows.saved).toSet() + ws.saved.filter { it.section != null }.map { it.sessionId }
    }
    val sections = remember(groups, pins, rows.saved) {
        SessionSections(
            waitingRows(live, ws, filter),
            pinnedRows(live, ws, filter),
            sectionRows(live, ws, filter),
            projectGroups(groups, pins, rows.saved, held)
        )
    }
    val done = remember(live, ws, segment) {
        val mine = groupByRepo(live, ws).filter { segmentOf(it.key) == segment }
        doneChats(mine.flatMap { it.open }, mine.flatMap { it.recent }, rows.seen, rows.saved)
    }
    return SessionsData(sections, done)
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
    val ws = rows.ws
    val connected by hub.connected.collectAsStateWithLifecycle()
    val segment by hub.chatSegment.collectAsStateWithLifecycle()
    val data = rememberSessionsData(rows, filters.filter, segment, held)
    val waitingForServer = !connected && rows.live.isEmpty() && ws.saved.isEmpty() && ws.repos.isEmpty()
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
            PageHeader("Sessions", trailing = profileLabel(segment)) {
                IconBtn("mic", "Ask by voice", { hub.voiceRequest.tryEmit(Unit) })
                MoreButton { close ->
                    MenuLabel("Show")
                    listOf(WORK, PERSONAL).forEach { k ->
                        MenuItem(profileLabel(k), "", {
                            close()
                            hub.setChatSegment(k)
                        }, checked = segment == k)
                    }
                    MenuSeparator()
                    MarkAllRead(hub, data.done, close)
                    MenuItem("Refresh", "refresh", {
                        close()
                        refresh()
                    })
                }
            }
            PullToRefresh(refreshing, { refresh() }, Modifier.weight(1f)) {
                if (waitingForServer) {
                    OfflineSessions(rows)
                } else {
                    SessionsList(rows, filters, data.sections, hits, onUsage, onNewChat)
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
                ListRow(c.second.ifBlank { "Untitled" }, "Offline", clamp = ROW_TITLE_LINES, onClick = {
                    hub.open(c.first)
                    rows.onOpen()
                })
            }
        }
    }
}

// Which projects are unfolded: the ones the user opened or closed against their default (open unless idle for 2 days),
// and every one while searching.
private class Folds(private val flipped: MutableState<List<String>>, val searching: Boolean) {
    private val now = System.currentTimeMillis()

    fun open(g: RepoGroup) = searching || groupIdle(g.open.size, g.last, now) == (g.key in flipped.value)

    fun flip(g: RepoGroup) {
        flipped.value = if (g.key in flipped.value) flipped.value - g.key else flipped.value + g.key
    }
}

// Search and the chips scroll away with the list. All shows the sections, another chip its chats in one group.
@Composable
private fun SessionsList(
    rows: ChatRows,
    filters: SessionsFilters,
    list: SessionSections,
    hits: List<MessageHit>,
    onUsage: () -> Unit,
    onNewChat: (RepoChoice) -> Unit
) {
    val filter = filters.filter
    val searching = filter.isNotBlank()
    val flipped = rememberSaveable { mutableStateOf(listOf<String>()) }
    val folds = Folds(flipped, searching)
    val picked = remember(list, rows, filters.status) { rows.matching(list.chats, filters.status) }
    val bin = rememberBinState(rows, searching)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.fabClear)) {
        item(key = "search") { SearchField(filter, { filters.filter = it }, "Search repos and sessions") }
        item(key = "chips") { StatusChips(list.chats, rows, filters) }
        if (filters.byStatus) {
            pickedRows(rows, picked, noChats(filters.status))
        } else {
            if (!searching) resumeRow(rows, list.first(folds::open))
            noRows(rows, list, hits, searching)
            chatSections(rows, list)
            projects(rows, list, folds, { filters.repoKey = it.key }, onNewChat)
            if (hits.isNotEmpty()) messageHits(rows, hits, filter)
            binPart(rows, bin, filter)
            if (!searching) item(key = "usage") { AccountUsageRow(rows.hub, onUsage) }
        }
    }
    BinDialogs(rows.hub, bin)
}

private fun LazyListScope.noRows(
    rows: ChatRows,
    list: SessionSections,
    hits: List<MessageHit>,
    searching: Boolean
) {
    if (list.chats.isEmpty() && hits.isEmpty()) item(key = "empty") { EmptySessions(rows.hub, searching) }
}

private fun LazyListScope.projects(
    rows: ChatRows,
    list: SessionSections,
    folds: Folds,
    onAll: (RepoGroup) -> Unit,
    onNewChat: (RepoChoice) -> Unit
) {
    val shown = if (list.projects.size == 1) ONLY_GROUP_SHOWN else GROUP_SHOWN
    for ((g, items) in list.projects) {
        val view = projectView(g, items, folds.open(g), if (folds.searching) items.size else shown)
        projectGroup(rows, view, { folds.flip(g) }, { onAll(g) }) {
            onNewChat(RepoChoice(g.key, g.name))
        }
    }
}

private fun projectView(g: RepoGroup, items: List<ChatItem>, open: Boolean, max: Int) = ProjectView(
    g,
    open,
    if (open) items.take(max) else emptyList(),
    items.size
)

private fun noneOf(status: StatusFilter) =
    if (status == StatusFilter.Needs) "No chat needs you" else "No ${status.label.lowercase()} chats"

private fun noChats(status: StatusFilter, where: String = "") =
    if (status == StatusFilter.All) "No chats$where yet" else "${noneOf(status)}$where"

private fun LazyListScope.pickedRows(rows: ChatRows, chats: List<ChatItem>, empty: String) {
    if (chats.isEmpty()) {
        item(key = "empty") { EmptyState(empty, icon = "comment-discussion", small = false) }
    }
    lazyGroup(chats, { "st-${it.key}" }) { rows.Row(it) }
}

private fun LazyListScope.resumeRow(rows: ChatRows, first: ChatItem?) {
    val chat = resumeChat(rows.live, rows.ws.saved)?.takeIf { !it.isRow(first) } ?: return
    item(key = "resume") { ResumeRow(rows, chat) }
}

private fun LazyListScope.chatSections(rows: ChatRows, list: SessionSections) {
    // No count here: the Needs you chip has it.
    if (list.waiting.isNotEmpty()) {
        item(key = "needs-head") { SectionHeader("Needs you", color = av.warn, caps = true) }
        lazyGroup(list.waiting, { "needs-${it.id}" }) { rows.LiveRow(it) }
    }
    if (list.pinned.isNotEmpty()) {
        item(key = "pinned-head") { SectionHeader("Pinned", list.pinned.size.toString(), caps = true) }
        lazyGroup(list.pinned, { "pin-${it.key}" }) { rows.Row(it) }
    }
    for ((name, items) in list.sections) {
        item(key = "sec-head-$name") { SectionHeader(name, items.size.toString(), caps = true) }
        lazyGroup(items, { "sec-$name-${it.key}" }) { rows.Row(it) }
    }
}

private class BinState {
    var chats by mutableStateOf(emptyList<BinnedSession>())
    var open by mutableStateOf(false)
    var emptying by mutableStateOf(false)
    var deleting by mutableStateOf<BinnedSession?>(null)
}

private fun LazyListScope.binPart(rows: ChatRows, bin: BinState, filter: String) =
    binRows(rows, bin.chats, filter, bin.open, { bin.open = !bin.open }, { bin.emptying = true }) { bin.deleting = it }

@Composable
private fun rememberBinState(rows: ChatRows, searching: Boolean): BinState {
    val chats by rows.hub.bin.collectAsStateWithLifecycle()
    val state = remember { BinState() }
    LaunchedEffect(chats) { state.chats = chats }
    LaunchedEffect(searching) { state.open = false }
    return state
}

@Composable
private fun BinDialogs(hub: Hub, bin: BinState) {
    if (bin.emptying) {
        ConfirmDialog(
            "Empty the bin?",
            "${plural(bin.chats.size, "chat")}\n\nThe transcripts are removed permanently.",
            "Empty bin",
            {
                bin.emptying = false
                hub.emptyBin()
            },
            onDismiss = { bin.emptying = false }
        )
    }
    bin.deleting?.let { b ->
        ConfirmDialog(
            "Delete this chat?",
            "${b.title.ifBlank { UNTITLED }}\n\nThe transcript is removed permanently.",
            "Delete",
            {
                bin.deleting = null
                hub.deleteFromBin(b.sessionId)
            },
            onDismiss = { bin.deleting = null }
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

// The archived chats, folded on every open of the page; while searching, only the matching ones behind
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

private fun LazyListScope.messageHits(rows: ChatRows, hits: List<MessageHit>, filter: String) {
    val chats = searchHitRows(hits)
    item(key = "msg-head") { SectionHeader("Messages", chats.size.toString(), caps = true) }
    val now = System.currentTimeMillis()
    lazyGroup(chats, { "msg-${it.session}" }) { r ->
        val h = r.hit
        val meta = messageMeta(h.copy(title = rows.saved[r.session]?.title?.ifBlank { null } ?: h.title), now)
        ListRow(
            boldMatches(hitText(h.text), filter),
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

// The chat touched last, on its own row while it is not the first one of the list.
@Composable
private fun ResumeRow(rows: ChatRows, chat: ResumeChat) {
    val ws = rows.ws
    ListRow(
        chat.title.ifBlank { UNTITLED },
        "Resume · ${folderName(folderKey(chat.cwd, ws.repos, ws.trees))}",
        leading = { AvIcon("history", tint = av.fgMuted) },
        trailing = { RowAge(chat.at) },
        clamp = ROW_TITLE_LINES,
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
@Composable
private fun EmptySessions(hub: Hub, searching: Boolean) {
    val segment by hub.chatSegment.collectAsStateWithLifecycle()
    if (searching) {
        EmptyState("No repo or chat matches", icon = "search", small = false)
    } else {
        EmptyState(
            "No ${profileLabel(segment).lowercase()} chats yet",
            "Chats you start show here",
            icon = "comment-discussion",
            small = false
        )
    }
}
