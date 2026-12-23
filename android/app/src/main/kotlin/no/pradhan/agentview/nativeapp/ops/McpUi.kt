package no.pradhan.agentview.nativeapp.ops

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.mcpConnectors
import no.pradhan.agentview.nativeapp.app.hub.mcpProbe
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.app.hub.quietCommand
import no.pradhan.agentview.nativeapp.app.hub.refreshMcpGroups
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.ConnectorGroup
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Status
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.color
import no.pradhan.agentview.nativeapp.ui.motionOff
import no.pradhan.agentview.nativeapp.ui.pushTransition
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.stateLine
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.LoadState
import no.pradhan.agentview.nativeapp.workspace.PageBody
import no.pradhan.agentview.nativeapp.workspace.pageRepo

// What the list shows: the rows the search and the filter let through, and the counts of the filter's choices.
private class McpShown(rows: List<McpRow>, val hidden: Set<String>, query: String, saved: McpFilter) {
    private val searched = rows.filter { mcpMatches(it, query) }
    private val isHidden: (McpRow) -> Boolean = { mcpKey(it) in hidden }
    val menu: McpMenu = mcpFilterCounts(searched, saved, isHidden)
    val filter: McpFilter = mcpValidFilter(saved, menu)
    private val list = mcpNeedsFirst(mcpList(searched, filter, isHidden))
    private val needs = mcpStatusCounts(list).needsYou
    val needsYou = list.take(needs)
    val others = list.drop(needs)
    val empty = list.isEmpty()
}

private fun savedFilter(hub: Hub) = hub.prefs.getString("mcpFilter", null)?.split("|")?.takeIf { it.size == 2 }
    ?.let { McpFilter(it[0], it[1]) } ?: McpFilter()

// MCP servers: the probed servers with the chat's live state, those that need you first, with a search, a filter and a
// page for each.
@Composable
fun McpScreen(hub: Hub, onBack: () -> Unit) {
    val chat by hub.store.state.select { it.shownId }
    val session by hub.store.state.select { it.session }
    val events by hub.store.state.select { it.events }
    val connectors = (session?.capabilities ?: Capabilities()).can("connectors")
    var refresh by remember { mutableStateOf(false) }
    var connectorGroups by remember(chat) { mutableStateOf<List<ConnectorGroup>>(emptyList()) }

    fun useGroups(g: List<ConnectorGroup>) {
        connectorGroups = g
        val s = hub.store.state.value.session
        mcpLoggedInSince(s?.mcp ?: emptyList(), s?.account, g).forEach { hub.quietCommand(mcpReconnectCmd(it)) }
    }
    val (probe, reprobe) = rememberLoad(chat) {
        val fresh = refresh
        refresh = false
        hub.quietCommand(mcpStatusCmd())
        coroutineScope {
            if (connectors) launch { runCatching { hub.mcpConnectors(fresh) }.onSuccess(::useGroups) }
            hub.mcpProbe(fresh)
        }
    }
    val check = {
        refresh = true
        reprobe()
    }
    LaunchedEffect(Unit) { hub.refreshMcpGroups() }
    var sel by rememberSaveable(chat) { mutableStateOf<String?>(null) }
    val live = session?.mcp ?: emptyList()
    val account = session?.account
    val rows = remember(probe.data, live, account, connectorGroups, connectors) {
        mergeMcp(probe.data ?: emptyList(), live)
            .let { if (connectors) mcpWithGroups(it, account, connectorGroups) else it }
    }
    val calls = remember(events) { mcpCalls(events) }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val still = motionOff()
    val shown = sel?.takeIf { s -> rows.any { mcpKey(it) == s } }
    AnimatedContent(shown, Modifier.fillMaxSize(), transitionSpec = { pushTransition(still) }, label = "mcp") { key ->
        val current = rows.firstOrNull { mcpKey(it) == key }
        if (current != null) {
            McpDetail(hub, current, calls[mcpSlug(current.name)], check, {
                scope.launch { runCatching { hub.mcpConnectors(true) }.onSuccess(::useGroups) }
            }) { sel = null }
        } else {
            McpListPage(hub, rows, probe, check, listState, onBack) { sel = mcpKey(it) }
        }
    }
}

@Composable
private fun McpListPage(
    hub: Hub,
    rows: List<McpRow>,
    probe: Loaded<*>,
    check: () -> Unit,
    listState: LazyListState,
    onBack: () -> Unit,
    onOpen: (McpRow) -> Unit
) {
    val session by hub.store.state.select { it.session }
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    var saved by remember { mutableStateOf(savedFilter(hub)) }
    var filtering by remember { mutableStateOf(false) }
    val hidden = remember(rows, groups) { mcpSections(rows, groups).hidden.map(::mcpKey).toSet() }
    val list = remember(rows, hidden, query, saved) { McpShown(rows, hidden, query, saved) }
    val setFilter = { f: McpFilter ->
        saved = f
        hub.prefs.edit().putString("mcpFilter", "${f.show}|${f.where}").apply()
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader("MCP servers", onBack) {
            MoreButton { close ->
                if (!hub.readOnly) McpAddItems(hub, session?.provider == "claude", session?.account, close)
                MenuItem("Check the servers", "refresh", {
                    close()
                    check()
                }, enabled = !probe.busy)
            }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize(), listState) {
                item { ServersState(hub, probe, rows.isEmpty(), session?.provider, check) }
                if (rows.isNotEmpty()) {
                    item { ServerSearch(query, { query = it }, list.filter != McpFilter()) { filtering = true } }
                    item {
                        NoMatch(list, query) {
                            query = ""
                            setFilter(McpFilter())
                        }
                    }
                }
                serverRows(list, onOpen)
                item { NoConnectors(session?.capabilities, session?.provider) }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
    if (filtering) McpFilterSheet(list.menu, list.filter, setFilter) { filtering = false }
}

@Composable
private fun NoConnectors(caps: Capabilities?, provider: String?) {
    if (!(caps ?: Capabilities()).can("connectors")) {
        Hint("Connectors are not available in ${providerLabel(provider)} chats")
    }
}

@Composable
private fun ServerSearch(query: String, onQuery: (String) -> Unit, filtered: Boolean, onFilter: () -> Unit) = Row(
    Modifier.padding(end = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    SearchField(query, onQuery, "Search the servers", Modifier.weight(1f))
    IconBtn("list-filter", "Filter", onFilter, on = filtered)
}

@Composable
private fun ServersState(hub: Hub, probe: Loaded<*>, none: Boolean, provider: String?, check: () -> Unit) {
    if (probe.data == null || probe.error.isNotEmpty()) {
        LoadState("the servers", probe, check)
    } else if (none) {
        EmptyState("No MCP servers yet", small = false, action = {
            SetupButton(hub, "mcp", mcpCommand = if (provider == "codex") "codex mcp add" else "claude mcp add")
        })
    }
}

@Composable
private fun NoMatch(list: McpShown, query: String, onClear: () -> Unit) {
    if (!list.empty) return
    Column {
        Hint(mcpNoMatchText(query))
        if (list.filter != McpFilter()) {
            Button("Clear the filter", onClear, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4))
        }
    }
}

private fun LazyListScope.serverRows(list: McpShown, onOpen: (McpRow) -> Unit) {
    if (list.needsYou.isNotEmpty()) item(key = "needs") { GroupHeading("Needs you") }
    items(list.needsYou, key = ::mcpKey) { ServerRow(it) { onOpen(it) } }
    if (list.needsYou.isNotEmpty() && list.others.isNotEmpty()) item(key = "others") { GroupHeading("Other servers") }
    items(list.others, key = ::mcpKey) { ServerRow(it) { onOpen(it) } }
}

@Composable
private fun ServerRow(r: McpRow, onClick: () -> Unit) {
    val source = mcpSource(r)
    val (state, tone) = mcpState(r)
    ItemRow(
        mcpShortName(r.name),
        onClick,
        RowLead.None,
        line = if (r.status == "connected") source else stateLine(state, tone.status().color(), source)
    )
}

private fun BadgeTone.status() = when (this) {
    BadgeTone.Done -> Status.Ok
    BadgeTone.Failed -> Status.Err
    BadgeTone.Waiting -> Status.Warn
    BadgeTone.Running -> Status.Run
    else -> Status.Neutral
}

// web AddMenu: add a server through the chat, or a claude.ai connector on claude.ai.
@Composable
private fun McpAddItems(hub: Hub, claudeAi: Boolean, account: String?, close: () -> Unit) {
    val provider by hub.store.state.select { it.session?.provider }
    val prompt = setupPrompt("mcp", pageRepo(hub), if (provider == "codex") "codex mcp add" else "claude mcp add")
    MenuItem("Add MCP server with ${providerLabel(provider)}", "add", {
        close()
        hub.askChat(prompt)
    })
    if (claudeAi) {
        MenuItem("Add claude.ai connector", "globe", {
            close()
            hub.openConnectors(account) {}
        })
    }
}

// The filter (web FilterMenu): Show, then Source when rows come from more than one place, with a check on the current
// one.
@Composable
private fun McpFilterSheet(menu: McpMenu, filter: McpFilter, onChange: (McpFilter) -> Unit, onDismiss: () -> Unit) {
    val pick = { f: McpFilter ->
        onDismiss()
        onChange(f)
    }
    Sheet(onDismiss, "Show", padded = false, full = false) {
        menu.show.forEach { (k, _) ->
            val label = MCP_SHOWS.first { it.first == k }.second
            ChoiceRow(label, checked = filter.show == k, onClick = { pick(filter.copy(show = k)) })
        }
        if (menu.where.size > 2) {
            GroupHeading("Source")
            menu.where.forEach { (k, _) ->
                ChoiceRow(mcpWhereLabel(k), checked = filter.where == k, onClick = { pick(filter.copy(where = k)) })
            }
        }
    }
}
