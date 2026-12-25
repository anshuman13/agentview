package no.pradhan.agentview.nativeapp.sessions

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.menu.NoMac
import no.pradhan.agentview.nativeapp.sessions.all.AllChats
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED

// Where you are in Sessions: its list is the start, and a page you open is put on top.
// All chats, with the search field ready to type in or not.
private const val SEARCH = "search"
private const val ALL = "all"
private const val NEEDS = "needs"

// With the folder of the project after it.
private const val PROJECT = "project:"

// Sessions: first what needs you, then the pinned chats, those at work and the earlier ones.
@Composable
fun SessionsScreen(hub: Hub, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val dialogs = remember { SessionDialogs() }
    var pages by rememberSaveable { mutableStateOf(listOf<String>()) }
    val rows = rememberSessionRows(hub, dialogs, onOpen)
    val offline by hub.shell.offline.collectAsStateWithLifecycle()
    val beside by hub.shell.chatShows.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { hub.refreshWorkspace() }
    val back = { pages = pages.dropLast(1) }
    BackHandler(pages.isNotEmpty()) { back() }
    Column(modifier.fillMaxSize()) {
        val page = pages.lastOrNull()
        if (page == null) ListHeader(rows) { pages = pages + it }
        // Beside a chat the line over the whole window says it.
        if (offline && !beside) NoMac("You can read the chats saved here", hub::retry)
        when (page) {
            null -> SessionsBody(rows, offline, Modifier.weight(1f)) { pages = pages + it }
            NEEDS -> NeedsPage(rows, back)
            else -> if (page.startsWith(PROJECT)) {
                ProjectPage(rows, page.removePrefix(PROJECT), back) { pages = pages + it }
            } else {
                AllChats(rows, back, focus = page == SEARCH)
            }
        }
    }
    ShownDialog(rows)
}

@Composable
private fun ListHeader(rows: SessionRows, onPage: (String) -> Unit) {
    PageHeader("Sessions") {
        IconBtn("search", "Search", { onPage(SEARCH) })
        IconBtn("add", "New chat", { rows.dialogs.shown = SessionDialog.New(null) })
    }
}

@Composable
private fun SessionsBody(
    rows: SessionRows,
    offline: Boolean,
    modifier: Modifier = Modifier,
    onPage: (String) -> Unit
) {
    val hub = rows.hub
    val read by hub.chatsRead.collectAsStateWithLifecycle()
    val failed by hub.chatsFailed.collectAsStateWithLifecycle()
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val refresh: () -> Unit = {
        scope.launch {
            refreshing = true
            hub.refreshWorkspace(force = true)?.join()
            refreshing = false
        }
    }
    val list = remember(rows.live, rows.ws) { chatList(sessionGroups(rows.live, rows.ws), System.currentTimeMillis()) }
    PullToRefresh(refreshing, refresh, modifier) {
        when {
            !list.empty -> Chats(rows, list, refresh.takeIf { failed && !offline }, onPage)
            offline -> OfflineChats(rows)
            failed -> LoadFailed(refresh)
            read -> NoChats(rows)
            else -> Loading("Loading…", small = false)
        }
    }
}

// With onRetry only the open chats are there: the saved ones did not load.
@Composable
private fun Chats(rows: SessionRows, list: ChatList, onRetry: (() -> Unit)?, onPage: (String) -> Unit) =
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        group("Needs you", list.needs.rows) { rows.NeedsRow(it) }
        if (list.needs.more) item(key = "more-needs") { PageLink("All that need you") { onPage(NEEDS) } }
        group("Pinned", list.pinned) { rows.Listed(it) }
        group("Working", list.working) { rows.Listed(it) }
        group("Earlier", list.earlier) { rows.Listed(it) }
        items(list.projects, key = { "more-$it" }) { PageLink("All in ${folderName(it)}") { onPage(PROJECT + it) } }
        if (onRetry != null) item(key = "failed") { LoadFailed(onRetry, small = true) }
        item(key = "all") { PageLink("All chats") { onPage(ALL) } }
    }

private fun LazyListScope.group(title: String, list: List<SessionEntry>, row: @Composable (SessionEntry) -> Unit) {
    if (list.isEmpty()) return
    item(key = "group-$title") { GroupHeading(title, muted = true) }
    lined(list, { it.key }, row)
}

// Each row with a thin line under it.
private fun <T> LazyListScope.lined(list: List<T>, key: (T) -> Any, row: @Composable (T) -> Unit) =
    items(list, key = key) {
        row(it)
        Divider(Modifier.padding(horizontal = Tokens.listPad))
    }

// To a page with more chats, from the edge where the headings start.
@Composable
private fun PageLink(text: String, onClick: () -> Unit) = MoreRow(text, onClick, start = Tokens.listPad)

// One you put off can be answered from its row.
@Composable
private fun SessionRows.Listed(e: SessionEntry) = Column {
    Row(e)
    if (e.state == ChatState.Later && !hub.readOnly) {
        val pad = Modifier.padding(start = Tokens.ringText, bottom = Tokens.sp6)
        Button("Answer now", { answerNow(e) }, pad, size = ButtonSize.Sm)
    }
}

// Every chat that waits, longest first.
@Composable
private fun ColumnScope.NeedsPage(rows: SessionRows, onBack: () -> Unit) {
    val waiting = remember(rows.live, rows.ws) { sessionGroups(rows.live, rows.ws).waiting() }
    PageHeader("Needs you", onBack)
    if (waiting.isEmpty()) return EmptyState("Nothing needs you", small = false)
    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        lined(waiting, { it.key }) { rows.NeedsRow(it) }
    }
}

// Every chat of a project, with what it does and when it was last used.
@Composable
private fun ColumnScope.ProjectPage(
    rows: SessionRows,
    project: String,
    onBack: () -> Unit,
    onPage: (String) -> Unit
) {
    val chats = remember(rows.live, rows.ws, project) { sessionGroups(rows.live, rows.ws).inProject(project) }
    PageHeader(folderName(project), onBack) {
        IconBtn("search", "Search", { onPage(SEARCH) })
        if (!rows.hub.readOnly) IconBtn("add", "New chat", { rows.dialogs.shown = SessionDialog.New(project) })
    }
    if (chats.isEmpty()) return EmptyState("No chats yet", small = false)
    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        lined(chats, { it.key }) { rows.ProjectRow(it) }
    }
}

@Composable
private fun NoChats(rows: SessionRows) = EmptyState("No chats yet", small = false) {
    Button("New chat", { rows.dialogs.shown = SessionDialog.New(null) })
}

@Composable
private fun LoadFailed(onRetry: () -> Unit, small: Boolean = false) =
    EmptyState("The chats could not be loaded.", small = small) { Button("Retry", onRetry) }

// Without the server: the chats this phone keeps a copy of.
@Composable
private fun OfflineChats(rows: SessionRows) {
    val saved = remember { rows.hub.savedChats() }
    if (saved.isEmpty()) return EmptyState("Waiting for the server", icon = "plug", small = false)
    LazyColumn(Modifier.fillMaxSize()) {
        item(key = "saved") { GroupHeading("Saved on this phone", muted = true) }
        lined(saved, { it.first }) { (id, title) ->
            ItemRow(title.ifBlank { UNTITLED }, {
                rows.hub.open(id)
                rows.onOpen()
            }, RowLead.Blank, middle = true)
        }
    }
}
