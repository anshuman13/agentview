package no.pradhan.agentview.nativeapp.sessions

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadBin
import no.pradhan.agentview.nativeapp.app.hub.markRead
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.chat.chats.rememberAskReady
import no.pradhan.agentview.nativeapp.ops.rememberNearLimit
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GROUP_ROWS
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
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
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.stateLine

// Sessions: the chat that needs you first with its question and its two answers, then the others that need you, what
// works, what is ready for you and the rest. Every project is in the one list.
@Composable
fun SessionsScreen(hub: Hub, onOpen: () -> Unit, onUsage: () -> Unit, modifier: Modifier = Modifier) {
    val dialogs = remember { SessionDialogs() }
    var searching by rememberSaveable { mutableStateOf(false) }
    val rows = rememberSessionRows(hub, dialogs, onOpen)
    LaunchedEffect(Unit) {
        hub.refreshWorkspace()
        hub.loadBin()
    }
    Column(modifier.fillMaxSize()) {
        if (searching) {
            BackHandler { searching = false }
            SessionSearch(rows) { searching = false }
        } else {
            PageHeader("Sessions") {
                IconBtn("search", "Search", { searching = true })
                IconBtn("add", "New chat", { dialogs.shown = SessionDialog.New(null) })
            }
            SessionsBody(rows, onUsage, Modifier.weight(1f))
        }
    }
    ShownDialog(rows)
}

@Composable
private fun SessionsBody(rows: SessionRows, onUsage: () -> Unit, modifier: Modifier = Modifier) {
    val hub = rows.hub
    val connected by hub.connected.collectAsStateWithLifecycle()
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
    val groups = rememberGroups(rows)
    val waiting = !connected && groups.all.isEmpty() && rows.ws.repos.isEmpty()
    PullToRefresh(refreshing, refresh, modifier) {
        if (waiting) OfflineChats(rows) else GroupedChats(rows, groups, onUsage)
    }
}

// The rows of Earlier keep the order they had when the page opened. The saved chats come after the open ones, so the
// order is taken again with them.
@Composable
private fun rememberGroups(rows: SessionRows): SessionGroups {
    val held = remember(rows.ws.saved.isEmpty()) { HeldKeys() }
    return remember(rows.live, rows.ws, held) {
        sessionGroups(rows.live, rows.ws, held.keys).also { g -> held.keys = g.earlier.map { it.heldKey } }
    }
}

private class HeldKeys(var keys: List<String> = emptyList())

@Composable
private fun GroupedChats(rows: SessionRows, groups: SessionGroups, onUsage: () -> Unit) {
    val near = rememberNearLimit(rows.hub)
    var opened by rememberSaveable { mutableStateOf(listOf<String>()) }
    val open = { title: String -> opened = opened + title }
    val first = groups.needs.firstOrNull()
    val read = groups.ready.filter { it.state == ChatState.Done }.mapNotNull { it.sessionId }
    val hold = if (read.isEmpty()) {
        emptyList()
    } else {
        listOf(RowSwipe("Mark all read", "check-all") { rows.hub.markRead(read) })
    }
    val above = groups.needs.size + minOf(groups.working.size, GROUP_ROWS) + minOf(groups.ready.size, GROUP_ROWS)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        if (near != null) item(key = "usage") { MoreRow(near, onUsage, start = Tokens.listPad) }
        if (groups.all.isEmpty()) item(key = "empty") { NoChats(rows) }
        if (first != null) item(key = first.key) { FirstAsk(rows, first) }
        items(groups.needs.drop(1), key = { it.key }) { rows.Row(it) }
        chats(rows, WORKING, groups.working, WORKING in opened, { open(WORKING) })
        chats(rows, READY, groups.ready, READY in opened, { open(READY) }, hold = hold)
        chats(rows, EARLIER, groups.earlier, EARLIER in opened, { open(EARLIER) }, earlierRows(above))
    }
}

private fun LazyListScope.chats(
    rows: SessionRows,
    title: String,
    list: List<SessionEntry>,
    open: Boolean,
    onOpen: () -> Unit,
    limit: Int = GROUP_ROWS,
    hold: List<RowSwipe> = emptyList()
) = itemGroup(title, list, { it.key }, open, onOpen, limit, hold, { "Show all ${list.size}" }) { rows.Row(it) }

@Composable
private fun NoChats(rows: SessionRows) = EmptyState("No chats yet", icon = "comment-discussion", small = false) {
    Button("New chat", { rows.dialogs.shown = SessionDialog.New(null) }, variant = ButtonVariant.Filled)
}

// The chat that waits longest, with what it asks in full. A plain permission has its two answers here; a tap anywhere
// else opens the chat, which has the rest.
@Composable
private fun FirstAsk(rows: SessionRows, e: SessionEntry) {
    val readOnly = rows.hub.readOnly
    val ask = remember(e.chat.id, e.chat.request, readOnly) { e.chat.rowAsk(readOnly) }
    Group {
        rows.Row(e, line = stateLine("Needs you", av.needsYou, e.place))
        val asked = e.chat.askText()
        val text = Modifier.fillMaxWidth().clickable(onClickLabel = "Open the chat") { rows.open(e) }
            .padding(start = Tokens.ringText, end = Tokens.listPad, bottom = Tokens.sp6)
        Column(text, Arrangement.spacedBy(Tokens.sp2)) {
            if (asked.isNotEmpty()) Text(asked, style = Type.body, color = av.fg)
            if (!ask?.subject.isNullOrEmpty()) Text(ask!!.subject, style = Type.meta, color = av.fgMuted)
        }
        if (ask != null) key(ask.id) { AskButtons(rows.hub, ask) }
    }
}

@Composable
private fun AskButtons(hub: Hub, ask: RowAsk) {
    val answer = { allow: Boolean ->
        if (stillAsks(hub.store.state.value.live, ask)) {
            hub.permission(ask.id, allow, chat = ask.chat)
        } else {
            hub.notify("Already answered")
        }
    }
    val pad = Modifier.padding(start = Tokens.ringText - Tokens.listPad, bottom = Tokens.sp6)
    ButtonRow(pad.noTaps(!rememberAskReady())) {
        Button("Deny", { answer(false) }, Modifier.weight(1f))
        Button("Allow", { answer(true) }, Modifier.weight(1f), variant = ButtonVariant.Filled)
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

private const val WORKING = "Working"
private const val READY = "Ready for you"
private const val EARLIER = "Earlier"
