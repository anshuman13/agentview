package no.pradhan.agentview.nativeapp.ops

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.command
import no.pradhan.agentview.nativeapp.app.hub.loginMcp
import no.pradhan.agentview.nativeapp.app.hub.mcpConnectors
import no.pradhan.agentview.nativeapp.app.hub.mcpIcon
import no.pradhan.agentview.nativeapp.app.hub.mcpProbe
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.app.hub.quietCommand
import no.pradhan.agentview.nativeapp.app.hub.refreshMcpGroups
import no.pradhan.agentview.nativeapp.app.hub.saveMcpGroup
import no.pradhan.agentview.nativeapp.app.hub.setMcpConnector
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.chat.composer.useText
import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.Connector
import no.pradhan.agentview.nativeapp.net.ConnectorGroup
import no.pradhan.agentview.nativeapp.net.McpTool
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.motionOff
import no.pradhan.agentview.nativeapp.ui.pushTransition
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody
import no.pradhan.agentview.nativeapp.workspace.WorkspaceHeader
import no.pradhan.agentview.nativeapp.workspace.openLink
import no.pradhan.agentview.nativeapp.workspace.pageRepo

private const val LOGO_CACHE_SIZE = 128
private const val LOGIN_POLLS = 120
private const val LOGIN_POLL_MS = 5000L
private const val TOOL_FILTER_MIN = 6

// MCP Servers (web/src/ops/McpStatus.tsx): the probed servers with the chat's live state, grouped by where they come
// from, with status and source filter chips, and a detail page.
@Composable
fun McpScreen(hub: Hub, onBack: () -> Unit) {
    val chat by hub.store.state.select { it.shownId }
    val session by hub.store.state.select { it.session }
    val events by hub.store.state.select { it.events }
    val connectors = (session?.capabilities ?: Capabilities()).can("connectors")
    var refresh by remember { mutableStateOf(false) }
    var connectorGroups by remember(chat) { mutableStateOf<List<ConnectorGroup>>(emptyList()) }

    // A connector logged in on claude.ai after the chat started only shows up once the chat reconnects it.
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
            if (connectors) {
                launch {
                    runCatching { hub.mcpConnectors(fresh) }.onSuccess(::useGroups)
                }
            }
            hub.mcpProbe(fresh)
        }
    }
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { hub.refreshMcpGroups() }
    var sel by rememberSaveable(chat) { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    val live = session?.mcp ?: emptyList()
    val account = session?.account
    val provider = session?.provider
    val rows =
        remember(
            probe.data,
            live,
            account,
            connectorGroups,
            connectors
        ) {
            mergeMcp(
                probe.data ?: emptyList(),
                live
            ).let { if (connectors) mcpWithGroups(it, account, connectorGroups) else it }
        }
    val calls = remember(events) { mcpCalls(events) }
    val sections = remember(rows, groups) { mcpSections(rows, groups) }
    val personal = remember(sections) { sections.personal.map(::mcpKey).toSet() }
    var saved by remember {
        mutableStateOf(
            hub.prefs.getString("mcpFilter", null)?.split("|")?.takeIf {
                it.size == 2
            }?.let { McpFilter(it[0], it[1]) } ?: McpFilter()
        )
    }
    fun setFilter(f: McpFilter) {
        saved = f
        hub.prefs.edit().putString("mcpFilter", "${f.show}|${f.where}").apply()
    }
    val shownRows = remember(sections) { sections.work + sections.personal }
    val hidden = remember(sections) { sections.hidden.map(::mcpKey).toSet() }
    val isHidden = { r: McpRow -> mcpKey(r) in hidden }
    val searched = remember(rows, query) { rows.filter { mcpMatches(it, query) } }
    val menu = remember(searched, saved, hidden) { mcpFilterCounts(searched, saved, isHidden) }
    val filter = mcpValidFilter(saved, menu)
    val narrowed = query.isNotBlank() || filter != McpFilter()
    val list = remember(searched, filter, hidden) { mcpList(searched, filter, isHidden) }

    val scope = rememberCoroutineScope()
    fun recheckConnectors() {
        scope.launch { runCatching { hub.mcpConnectors(true) }.onSuccess(::useGroups) }
    }

    fun setGroup(service: String, group: String) {
        val before = groups
        hub.mcpGroups.value = if (group == "shown") groups - service else groups + (service to group)
        hub.saveMcpGroup(service, group) { ok -> if (!ok) hub.mcpGroups.value = before }
    }

    val shown = sel?.takeIf { s -> rows.any { mcpKey(it) == s } }
    val still = motionOff()
    val mcp = remember(shownRows) { mcpStatusCounts(shownRows) }
    val listState = rememberLazyListState()
    AnimatedContent(shown, Modifier.fillMaxSize(), transitionSpec = { pushTransition(still) }, label = "mcp") { key ->
        val current = rows.firstOrNull { mcpKey(it) == key }
        if (current != null) {
            McpDetail(
                hub,
                current,
                calls[mcpSlug(current.name)],
                groups,
                ::setGroup,
                ::recheckConnectors,
                onBack = { sel = null }
            )
        } else {
            Column(Modifier.fillMaxSize()) {
                WorkspaceHeader(
                    hub,
                    "MCP servers",
                    onBack,
                    sub = if (probe.data != null) {
                        "${mcp.connected} connected of ${mcp.total}" +
                            if (mcp.needsYou > 0) " · ${mcp.needsYou} need you" else ""
                    } else {
                        null
                    }
                ) {
                    IconBtn("refresh", "Check", {
                        refresh = true
                        reprobe()
                    }, enabled = !probe.busy)
                    if (!hub.readOnly) McpAddMenu(hub, provider == "claude", account)
                }
                PageBody {
                    LazyColumn(Modifier.fillMaxSize(), listState) {
                        item { ErrorHint(probe.error) }
                        if (probe.data == null && probe.error.isEmpty()) item { Loading("Checking the servers…") }
                        if (probe.data != null && rows.isEmpty()) {
                            item {
                                EmptyState(
                                    "No MCP servers yet",
                                    "Servers you add show here",
                                    action = {
                                        SetupButton(
                                            hub,
                                            "mcp",
                                            mcpCommand = if (provider == "codex") "codex mcp add" else "claude mcp add"
                                        )
                                    },
                                    icon = "plug"
                                )
                            }
                        }
                        if (!connectors) {
                            item {
                                Hint(
                                    "Connectors are not available in ${providerLabel(provider)} chats"
                                )
                            }
                        }
                        if (probe.data != null && rows.isNotEmpty()) {
                            item {
                                Row(
                                    Modifier.padding(end = Tokens.sp4),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    SearchField(query, { query = it }, "Search", Modifier.weight(1f))
                                    McpFilterMenu(menu, filter, ::setFilter)
                                }
                            }
                        }
                        if (narrowed && list.isEmpty()) {
                            item {
                                Row(
                                    Modifier.padding(horizontal = Tokens.listPad),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        mcpNoMatchText(query),
                                        Modifier.weight(1f),
                                        style = Type.footnote,
                                        color = av.fgMuted
                                    )
                                    if (filter != McpFilter()) {
                                        Button(
                                            "Clear filters",
                                            {
                                                query = ""
                                                setFilter(McpFilter())
                                            },
                                            variant = ButtonVariant.Plain,
                                            size = ButtonSize.Sm
                                        )
                                    }
                                }
                            }
                        }
                        if (list.isNotEmpty()) item(key = "rows") { McpGroup(hub, list, personal) { sel = mcpKey(it) } }
                        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
                    }
                }
            }
        }
    }
}

// web ToolInputs: the whole description, then each input with its type, whether it is required and its description.
@Composable
private fun McpToolSheet(t: McpTool, onDismiss: () -> Unit) {
    val props = (t.inputSchema?.get("properties") as? JsonObject).orEmpty()
    val required = (
        t.inputSchema?.get(
            "required"
        ) as? JsonArray
        )?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()
    Sheet(onDismiss, t.title ?: t.name, padded = false, full = false) {
        if (t.description.isNotBlank()) {
            Text(
                t.description,
                Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
                style = Type.body,
                color = av.fgMuted
            )
        }
        if (props.isNotEmpty()) {
            SectionHeader("Inputs", props.size.toString())
            Group {
                props.entries.forEachIndexed { i, (name, p) ->
                    if (i > 0) Hairline()
                    val o = p as? JsonObject
                    val type = listOfNotNull(
                        (o?.get("type") as? JsonPrimitive)?.contentOrNull,
                        "required".takeIf { name in required }
                    ).joinToString(" · ")
                    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
                        ) {
                            Text(name, style = Mono, color = av.fg)
                            if (type.isNotEmpty()) Text(type, style = Type.caption, color = av.fgMuted)
                        }
                        (
                            o?.get(
                                "description"
                            ) as? JsonPrimitive
                            )?.contentOrNull?.let { Text(it, style = Type.footnote, color = av.fgMuted) }
                    }
                }
            }
        }
    }
}

// web AddMenu: add a server through the chat, or a claude.ai connector on claude.ai.
@Composable
private fun McpAddMenu(hub: Hub, claudeAi: Boolean, account: String?) {
    var open by remember { mutableStateOf(false) }
    val provider by hub.store.state.select { it.session?.provider }
    val prompt = setupPrompt("mcp", pageRepo(hub), if (provider == "codex") "codex mcp add" else "claude mcp add")
    Box {
        IconBtn("add", "Add", { open = true })
        Menu(open, { open = false }) {
            MenuItem(
                "Add MCP server with ${providerLabel(provider)}",
                "terminal",
                {
                    open = false
                    hub.askChat(prompt)
                }
            )
            if (claudeAi) {
                MenuItem("Add claude.ai connector", "globe", {
                    open = false
                    hub.openConnectors(account) {}
                })
            }
        }
    }
}

// The filter menu (web FilterMenu): Show, then Source when rows come from more than one place, with a check on the
// current one.
@Composable
private fun McpFilterMenu(menu: McpMenu, filter: McpFilter, onChange: (McpFilter) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconBtn("list-filter", "Filter", { open = true }, on = filter != McpFilter())
        Menu(open, { open = false }) {
            MenuLabel("Show")
            menu.show.forEach { (k, _) ->
                MenuItem(
                    MCP_SHOWS.first { it.first == k }.second,
                    "",
                    {
                        open = false
                        onChange(filter.copy(show = k))
                    },
                    checked = filter.show == k
                )
            }
            if (menu.where.size > 2) {
                MenuSeparator()
                MenuLabel("Source")
                menu.where.forEach { (k, _) ->
                    MenuItem(
                        mcpWhereLabel(k),
                        "",
                        {
                            open = false
                            onChange(filter.copy(where = k))
                        },
                        checked = filter.where == k
                    )
                }
            }
        }
    }
}

// One row per server, by name (web ServiceRow): Web or Local icon, name, Type and Source under it, and the status at
// the end; Off rows are greyed.
@Composable
private fun McpGroup(hub: Hub, rows: List<McpRow>, personal: Set<String>, onOpen: (McpRow) -> Unit) {
    Group {
        rows.forEachIndexed { i, r ->
            key(mcpKey(r)) {
                if (i > 0) Hairline()
                ListRow(
                    mcpShortName(r.name),
                    mcpMeta(r, mcpKey(r) in personal),
                    leading = { McpIcon(hub, r) },
                    trailing = { McpStatus(r) },
                    lines = 1,
                    metaLines = 1,
                    muted = mcpStatusGroup(r) == "Off",
                    onClick = { onOpen(r) },
                )
            }
        }
    }
}

// web ServerIcon: the Web or Local glyph in a small bordered tile, like Claude's connector logos.
@Composable
private fun McpIcon(hub: Hub, r: McpRow) {
    val shape = RoundedCornerShape(Tokens.radiusSm)
    val web = mcpType(r) == "Web"
    var logo by remember(r.name, web) { mutableStateOf(if (web) mcpLogos.get(r.name) else null) }
    LaunchedEffect(r.name, web) {
        if (web && logo == null) {
            logo = withContext(Dispatchers.IO) {
                hub.mcpIcon(r.name, r.server.command)?.let {
                    BitmapFactory.decodeByteArray(it, 0, it.size)
                }?.also { mcpLogos.put(r.name, it) }
            }
        }
    }
    val b = logo
    Box(
        Modifier.size(
            Tokens.size2xl
        ).background(if (b != null) Color.White else av.raised, shape).border(Tokens.hairline, av.border, shape),
        contentAlignment = Alignment.Center
    ) {
        if (b != null) {
            Image(b.asImageBitmap(), null, Modifier.size(Tokens.iconSm))
        } else {
            AvIcon(if (web) "globe" else "terminal", null, Tokens.iconSm, tint = av.fgMuted)
        }
    }
}

private val mcpLogos = LruCache<String, Bitmap>(LOGO_CACHE_SIZE)

// The status at the end of a row (web StatusCell): a check when connected, a pulsing dot while connecting, else the
// reason.
@Composable
private fun McpStatus(r: McpRow) {
    val (label, tone) = mcpState(r)
    when {
        r.status == "pending" || r.status == "probing" -> StatusDot(DotState.Busy, desc = label)
        tone == BadgeTone.Done -> AvIcon("check", label, Tokens.iconMd, tint = av.ok)
        else -> Text(
            label,
            style = Type.footnote,
            color = if (tone == BadgeTone.Failed) av.err else av.fgMuted,
            maxLines = 1
        )
    }
}

// web ClaudeAiLogin and Login: the login page opens in a browser on the Mac; the hint says which and what to do next.
@Composable
private fun McpLoginRow(hub: Hub, r: McpRow, kind: McpLogin, recheck: () -> Unit) {
    var opened by remember(r.name, r.account) { mutableStateOf(false) }
    var busy by remember(r.name, r.account) { mutableStateOf(false) }
    // web ClaudeAiLogin: after Connect opens claude.ai, fresh connector lists every 5 s for up to 10 min until the
    // login shows up.
    if (kind == McpLogin.ClaudeAi && opened) {
        LaunchedEffect(
            r.name,
            r.account
        ) {
            repeat(LOGIN_POLLS) {
                delay(LOGIN_POLL_MS)
                recheck()
            }
        }
    }
    val hint = when {
        kind == McpLogin.ClaudeAi && opened -> "Opened in ${connectorsBrowser(
            r.account
        )} on the Mac. This page updates once you finish there."
        kind == McpLogin.ClaudeAi -> "Opens in ${connectorsBrowser(r.account)} on the Mac."
        opened -> "Opened in Chrome on the Mac. Reconnect once you finish there."
        else -> "Opens the login page in Chrome on the Mac."
    }
    val label = if (opened && kind != McpLogin.ClaudeAi) "Open again" else "Connect"
    ListRow("Connect", hint, metaLines = 3, trailing = {
        Button(label, {
            busy = true
            if (kind == McpLogin.ClaudeAi) {
                hub.openConnectors(r.account) {
                    busy = false
                    opened = opened || it
                }
            } else {
                hub.loginMcp(r.name, r.live) {
                    busy = false
                    opened = opened || it
                }
            }
        }, size = ButtonSize.Sm, enabled = !busy)
    })
}

// The detail page composes its sections like web ops/McpDetailSections.tsx: the More menu, the action buttons, the info
// list and the tools.
@Composable
private fun McpDetail(
    hub: Hub,
    r: McpRow,
    calls: Pair<Int, Int>?,
    groups: Map<String, String>,
    setGroup: (String, String) -> Unit,
    recheck: () -> Unit,
    onBack: () -> Unit
) {
    BackHandler(onBack = onBack)
    val (label, tone) = mcpState(r)
    val caps = hub.store.state.value.session?.capabilities ?: Capabilities()
    val canEdit = caps.can("mcpEdit")
    val st = mcpDetailState(r, canEdit, caps.can("connectors"))
    val canUse = st.use
    val canManage = st.manage && !hub.readOnly
    val use = { tool: String? -> hub.draftPrompt(useText(r.name, tool)) }
    var q by rememberSaveable(r.name) { mutableStateOf("") }
    val link = openLink()
    val group = when {
        r.account != null -> if (r.account == "main") "personal" else "work"
        groups[mcpGroupKey(r)] == "personal" -> "personal"
        else -> "work"
    }
    val tools = (r.server.tools ?: emptyList()).filter {
        q.isEmpty() || it.name.contains(q, true) || it.title?.contains(q, true) == true ||
            it.description.contains(q, true)
    }
    val url = r.server.command?.startsWith("http") == true
    var toolSheet by remember(r.name) { mutableStateOf<McpTool?>(null) }
    toolSheet?.let { McpToolSheet(it) { toolSheet = null } }
    Column(Modifier.fillMaxSize()) {
        WorkspaceHeader(hub, mcpShortName(r.name), onBack, sub = label) {
            McpDetailMenu(hub, r, st, groups[mcpHideKey(r)] == "hidden", group, url, setGroup, link)
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                val app = r.connector?.takeIf { !hub.readOnly }
                if (canUse || canManage || app != null) {
                    item {
                        McpDetailActions(
                            hub,
                            r,
                            app,
                            canUse,
                            canManage,
                            use,
                            link,
                            recheck
                        )
                    }
                }
                item { McpDetailInfo(hub, r, st, label, tone, group, url, canEdit, calls, recheck) }
                mcpDetailTools(r, tools, q, { q = it }, st, canUse, use) { toolSheet = it }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
}

@Composable
private fun McpDetailMenu(
    hub: Hub,
    r: McpRow,
    st: McpDetailState,
    hidden: Boolean,
    group: String,
    url: Boolean,
    setGroup: (String, String) -> Unit,
    link: (String) -> Unit
) {
    MoreButton { close ->
        MenuItem(
            if (hidden) "Show" else "Hide",
            if (hidden) "eye" else "eye-closed",
            {
                close()
                setGroup(mcpHideKey(r), if (hidden) "shown" else "hidden")
            }
        )
        if (r.account == null) {
            MenuItem(
                "Move to ${if (group == "work") "Personal" else "Work"}",
                "arrow-swap",
                {
                    close()
                    setGroup(mcpGroupKey(r), if (group == "work") "personal" else "work")
                }
            )
        }
        st.toggle?.let { t ->
            val on = t == "enable"
            MenuItem(
                if (on) "Enable" else "Disable for this chat",
                if (on) "play" else "circle-slash",
                {
                    close()
                    hub.command(mcpToggleCmd(r.name, on))
                }
            )
        }
        if (url) {
            r.server.command?.let { cmd ->
                MenuItem("Open URL", "link-external", {
                    close()
                    link(cmd)
                })
            }
        }
    }
}

@Composable
private fun McpDetailActions(
    hub: Hub,
    r: McpRow,
    app: Connector?,
    canUse: Boolean,
    canManage: Boolean,
    use: (String?) -> Unit,
    link: (String) -> Unit,
    recheck: () -> Unit
) {
    Row(
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (canUse) Button("Add to chat", { use(null) }, size = ButtonSize.Sm, icon = "comment")
        if (canManage) {
            Button(
                "Manage on claude.ai",
                { hub.openConnectors(r.account) {} },
                size = ButtonSize.Sm,
                icon = "key"
            )
        }
        app?.signInUrl?.let { u -> Button("Sign in", { link(u) }, size = ButtonSize.Sm, icon = "key") }
        if (app != null) {
            Button(
                if (app.enabled) "Turn off" else "Turn on",
                { hub.setMcpConnector(app.id, !app.enabled) { if (it) recheck() } },
                size = ButtonSize.Sm,
                icon = if (app.enabled) "circle-slash" else "play"
            )
        }
    }
}

@Composable
private fun McpDetailInfo(
    hub: Hub,
    r: McpRow,
    st: McpDetailState,
    label: String,
    tone: BadgeTone,
    group: String,
    url: Boolean,
    canEdit: Boolean,
    calls: Pair<Int, Int>?,
    recheck: () -> Unit
) {
    val (scope, where) = mcpScope(r.server.scope)
    Group(Modifier.padding(top = Tokens.sp4)) {
        ListRow("Status", r.server.version?.let { "v$it" }, trailing = {
            if (st.reconnect) {
                Button("Reconnect", { hub.command(mcpReconnectCmd(r.name)) }, size = ButtonSize.Sm)
            } else {
                Badge(label, tone)
            }
        })
        r.server.error?.takeIf { st.showError }?.let {
            Hairline()
            ListRow("Error", it, lines = 3)
        }
        if (!hub.readOnly) {
            st.login?.let { kind ->
                Hairline()
                McpLoginRow(hub, r, kind, recheck)
            }
        }
        r.server.command?.let {
            Hairline()
            ListRow(if (url) "URL" else "Command", it)
        }
        r.server.env?.takeIf { it.isNotEmpty() }?.let {
            Hairline()
            ListRow("Env", it.joinToString("  "))
        }
        Hairline()
        ListRow("From", r.source ?: (scope + if (where.isNotEmpty()) " · $where" else ""))
        Hairline()
        ListRow("In chat", st.inChat)
        Hairline()
        ListRow(
            if (r.account != null) "Account" else "Group",
            when {
                r.account != null -> ACCOUNT_LABEL[r.account] ?: r.account
                group == "work" -> "Work"
                else -> "Personal"
            }
        )
        if (!canEdit && r.connector == null) {
            Hairline()
            ListRow("Edit", "~/.codex/config.toml, then Reconnect")
        }
        mcpUsage(r, calls)?.let {
            Hairline()
            ListRow("Used in this chat", it)
        }
    }
}

private fun LazyListScope.mcpDetailTools(r: McpRow, tools: List<McpTool>, q: String, setQ: (String) -> Unit, st: McpDetailState, canUse: Boolean, use: (String?) -> Unit, onOpen: (McpTool) -> Unit) {
    val all = r.server.tools?.size ?: 0
    if (all > TOOL_FILTER_MIN) item { SearchField(q, setQ, "Filter tools") }
    if (tools.isEmpty()) {
        item {
            SectionHeader("Tools", all.toString())
            Group {
                st.noTools.let { (title, hint) ->
                    EmptyState(
                        if (r.server.tools.isNullOrEmpty()) title else "No tool matches",
                        hint.takeIf { r.server.tools.isNullOrEmpty() }
                    )
                }
            }
        }
    }
    mcpToolGroups(tools).filter { it.second.isNotEmpty() }.forEach { (name, list) ->
        item(key = name) { SectionHeader(name, list.size.toString()) }
        item(key = "$name-rows") {
            Group {
                list.forEachIndexed { i, t ->
                    if (i > 0) Hairline()
                    ListRow(
                        t.title ?: t.name,
                        firstLine(t.description).ifEmpty { null },
                        metaLines = 2,
                        below = mcpToolInputs(
                            t.inputSchema
                        )?.let { ins ->
                            {
                                Text(
                                    ins,
                                    style = Type.footnote,
                                    color = av.fgMuted,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        },
                        trailing = if (canUse) {
                            (
                                {
                                    IconBtn(
                                        "comment",
                                        "Add ${t.name} to chat",
                                        { use(t.name) }
                                    )
                                }
                                )
                        } else {
                            null
                        },
                        onClick = { onOpen(t) }
                    )
                }
            }
        }
    }
}
