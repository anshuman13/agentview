package no.pradhan.agentview.nativeapp.ops

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.command
import no.pradhan.agentview.nativeapp.app.hub.loginMcp
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.app.hub.saveMcpGroup
import no.pradhan.agentview.nativeapp.app.hub.setMcpConnector
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.chat.composer.useText
import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.McpTool
import no.pradhan.agentview.nativeapp.sessions.metaLine
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody
import no.pradhan.agentview.nativeapp.workspace.openLink

private const val LOGIN_POLLS = 120
private const val LOGIN_POLL_MS = 5000L
private const val TOOL_FILTER_MIN = 6

// A server's page: its state, one main button, its details and its tools. The rest is in the More menu.
@Composable
internal fun McpDetail(
    hub: Hub,
    r: McpRow,
    calls: Pair<Int, Int>?,
    onCheck: () -> Unit,
    recheck: () -> Unit,
    onBack: () -> Unit
) {
    BackHandler(onBack = onBack)
    val caps = hub.store.state.value.session?.capabilities ?: Capabilities()
    val st = mcpDetailState(r, caps.can("mcpEdit"), caps.can("connectors"))
    val use = { tool: String? -> hub.draftPrompt(useText(r.name, tool)) }
    var q by rememberSaveable(r.name) { mutableStateOf("") }
    val open = rememberSaveable(r.name) { mutableStateOf(listOf<String>()) }
    var shown by remember(r.name) { mutableStateOf<McpTool?>(null) }
    val all = r.server.tools.orEmpty()
    val tools = all.filter { toolMatches(it, q) }
    Column(Modifier.fillMaxSize()) {
        PageHeader(mcpShortName(r.name), onBack) {
            MoreButton { close -> McpDetailMenu(hub, r, st, recheck, close) }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { McpStatus(hub, r, st, onCheck) }
                item { McpActions(hub, r, st, { use(null) }, recheck) }
                item { McpDetails(hub, r, st, calls, caps.can("mcpEdit")) }
                if (all.size > TOOL_FILTER_MIN) item { SearchField(q, { q = it }, "Search the tools") }
                if (tools.isEmpty()) item { NoTools(r, st) }
                mcpTools(tools, open, q.isNotEmpty(), use.takeIf { st.use }) { shown = it }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
    shown?.let { t -> McpToolSheet(t, { use(t.name) }.takeIf { st.use }) { shown = null } }
}

private fun toolMatches(t: McpTool, q: String) =
    listOf(t.name, t.title.orEmpty(), t.description).any { it.contains(q, true) }

@Composable
private fun McpStatus(hub: Hub, r: McpRow, st: McpDetailState, onCheck: () -> Unit) {
    if (!st.showError) return FactRow("Status", mcpState(r).first)
    FailedState(
        "Could not connect to ${mcpShortName(r.name)}",
        { if (st.reconnect) hub.command(mcpReconnectCmd(r.name)) else onCheck() },
        small = true,
        action = if (st.reconnect) "Reconnect" else "Check again"
    )
}

@Composable
private fun NoTools(r: McpRow, st: McpDetailState) = Column {
    val (none, hint) = st.noTools
    if (r.server.tools.isNullOrEmpty()) {
        Hint(none)
        if (hint != null) Hint(hint)
    } else {
        Hint("No results")
    }
}

private fun LazyListScope.mcpTools(
    tools: List<McpTool>,
    open: MutableState<List<String>>,
    searching: Boolean,
    use: ((String) -> Unit)?,
    onOpen: (McpTool) -> Unit
) = mcpToolGroups(tools).forEach { (name, list) ->
    itemGroup(
        name,
        list.withIndex().toList(),
        key = { "$name-${it.index}" },
        open = searching || name in open.value,
        onOpen = { open.value += name },
        start = Tokens.listPad
    ) { (_, t) -> ToolRow(t, use) { onOpen(t) } }
}

@Composable
private fun ToolRow(t: McpTool, use: ((String) -> Unit)?, onOpen: () -> Unit) {
    val add = use?.let { RowSwipe("Add to chat", "comment") { it(t.name) } }
    val menu: @Composable ColumnScope.(() -> Unit) -> Unit = { close ->
        MenuItem("Add to chat", "comment", {
            close()
            add?.run?.invoke()
        })
    }
    ItemRow(
        t.title ?: t.name,
        onOpen,
        RowLead.None,
        line = firstLine(t.description),
        start = add,
        menu = menu.takeIf { add != null }
    )
}

// One entry of the server's More menu.
private class McpEntry(val text: String, val icon: String, val run: () -> Unit)

@Composable
private fun McpDetailMenu(hub: Hub, r: McpRow, st: McpDetailState, recheck: () -> Unit, close: () -> Unit) {
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    val link = openLink()
    val url = r.server.command?.takeIf { it.startsWith("http") }
    val entries = accountEntries(hub, r, st, recheck) + listOfNotNull(
        st.toggle?.let { chatEntry(hub, r, it == "enable") },
        if (r.account == null) moveEntry(hub, r, groups) else null,
        hideEntry(hub, r, groups[mcpHideKey(r)] == "hidden"),
        url?.let { McpEntry("Open URL", "link-external") { link(it) } }
    )
    entries.forEach { e ->
        MenuItem(e.text, e.icon, {
            close()
            e.run()
        })
    }
}

private fun accountEntries(hub: Hub, r: McpRow, st: McpDetailState, recheck: () -> Unit): List<McpEntry> {
    if (hub.readOnly) return emptyList()
    return listOfNotNull(
        r.connector?.let { app ->
            McpEntry(if (app.enabled) "Turn off" else "Turn on", if (app.enabled) "circle-slash" else "play") {
                hub.setMcpConnector(app.id, !app.enabled) { if (it) recheck() }
            }
        },
        if (st.manage) McpEntry("Manage on claude.ai", "key") { hub.openConnectors(r.account) {} } else null
    )
}

private fun chatEntry(hub: Hub, r: McpRow, on: Boolean) =
    McpEntry(if (on) "Enable" else "Disable for this chat", if (on) "play" else "circle-slash") {
        hub.command(mcpToggleCmd(r.name, on))
    }

private fun moveEntry(hub: Hub, r: McpRow, groups: Map<String, String>): McpEntry {
    val to = if (mcpGroup(r, groups) == "work") "personal" else "work"
    return McpEntry("Move to ${to.replaceFirstChar { it.uppercase() }}", "arrow-swap") {
        hub.setMcpGroup(mcpGroupKey(r), to)
    }
}

private fun hideEntry(hub: Hub, r: McpRow, hidden: Boolean) =
    McpEntry(if (hidden) "Show in the list" else "Hide from the list", if (hidden) "eye" else "eye-closed") {
        hub.setMcpGroup(mcpHideKey(r), if (hidden) "shown" else "hidden")
    }

private fun Hub.setMcpGroup(service: String, group: String) {
    val before = mcpGroups.value
    mcpGroups.value = if (group == "shown") before - service else before + (service to group)
    saveMcpGroup(service, group) { ok -> if (!ok) mcpGroups.value = before }
}

private fun mcpGroup(r: McpRow, groups: Map<String, String>) = when {
    r.account != null -> if (r.account == "main") "personal" else "work"
    else -> if (groups[mcpGroupKey(r)] == "personal") "personal" else "work"
}

// The page's buttons: Connect or Sign in where the server waits for that, else Add to chat, with Reconnect beside.
@Composable
private fun McpActions(hub: Hub, r: McpRow, st: McpDetailState, use: () -> Unit, recheck: () -> Unit) {
    val login = st.login.takeIf { !hub.readOnly }
    if (login != null) return McpLoginButtons(hub, r, st, login, recheck)
    val link = openLink()
    val signIn = r.connector?.signInUrl.takeIf { !hub.readOnly }
    val again = st.reconnect && !st.showError
    when {
        signIn != null -> ActionRow(hub, r, again, "Sign in") { link(signIn) }
        st.use -> ActionRow(hub, r, again, "Add to chat", run = use)
        again -> ActionRow(hub, r, reconnect = true)
    }
}

@Composable
private fun ActionRow(
    hub: Hub,
    r: McpRow,
    reconnect: Boolean,
    main: String? = null,
    enabled: Boolean = true,
    run: () -> Unit = {}
) = ButtonRow(Modifier.padding(vertical = Tokens.sp4)) {
    val each = Modifier.weight(1f)
    if (reconnect) Button("Reconnect", { hub.command(mcpReconnectCmd(r.name)) }, each, fill = true)
    if (main != null) Button(main, run, each, variant = ButtonVariant.Filled, enabled = enabled, fill = true)
}

// The login page opens in a browser on the Mac; the line under the button says which and what to do next (web
// ClaudeAiLogin).
@Composable
private fun McpLoginButtons(hub: Hub, r: McpRow, st: McpDetailState, login: McpLogin, recheck: () -> Unit) {
    var opened by remember(r.name, r.account) { mutableStateOf(false) }
    var busy by remember(r.name, r.account) { mutableStateOf(false) }
    // After Connect opens claude.ai, fresh connector lists every 5 s for up to 10 min until the login shows up.
    if (login == McpLogin.ClaudeAi && opened) {
        WhileStarted(r.name, r.account) {
            repeat(LOGIN_POLLS) {
                delay(LOGIN_POLL_MS)
                recheck()
            }
        }
    }
    val done = { ok: Boolean ->
        busy = false
        opened = opened || ok
    }
    val main = if (opened && login == McpLogin.OAuth) "Open again" else "Connect"
    ActionRow(hub, r, st.reconnect && !st.showError, main, enabled = !busy) {
        busy = true
        if (login == McpLogin.ClaudeAi) hub.openConnectors(r.account, done) else hub.loginMcp(r.name, r.live, done)
    }
    Hint(loginHint(login, opened, connectorsBrowser(r.account)))
}

private fun loginHint(kind: McpLogin, opened: Boolean, browser: String) = when {
    kind == McpLogin.ClaudeAi && opened -> "Opened in $browser on the Mac. This page updates once you finish there."
    kind == McpLogin.ClaudeAi -> "Opens in $browser on the Mac."
    opened -> "Opened in Chrome on the Mac. Reconnect once you finish there."
    else -> "Opens the login page in Chrome on the Mac."
}

@Composable
private fun McpDetails(hub: Hub, r: McpRow, st: McpDetailState, calls: Pair<Int, Int>?, canEdit: Boolean) {
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    var open by rememberSaveable(r.name) { mutableStateOf(false) }
    val s = r.server
    val (scope, where) = mcpScope(s.scope)
    val facts = listOf(
        "Error" to s.error.takeIf { st.showError },
        "Version" to s.version,
        (if (s.command?.startsWith("http") == true) "URL" else "Command") to s.command,
        "Env" to s.env?.joinToString("  "),
        "From" to (r.source ?: metaLine(scope, where)),
        "In chat" to st.inChat,
        if (r.account != null) {
            "Account" to (ACCOUNT_LABEL[r.account] ?: r.account)
        } else {
            "Group" to mcpGroup(r, groups).replaceFirstChar { it.uppercase() }
        },
        "Edit" to "~/.codex/config.toml, then Reconnect".takeIf { !canEdit && r.connector == null },
        "Used in this chat" to mcpUsage(r, calls)
    )
    MoreRow(if (open) "Hide details" else "Show details", { open = !open }, start = Tokens.listPad)
    if (open) facts.forEach { (name, value) -> if (!value.isNullOrEmpty()) ListRow(name, value) }
}

// web ToolInputs: the whole description, then each input with its type, whether it is required and its description.
@Composable
private fun McpToolSheet(t: McpTool, onUse: (() -> Unit)?, onDismiss: () -> Unit) {
    val props = (t.inputSchema?.get("properties") as? JsonObject).orEmpty()
    val required = (t.inputSchema?.get("required") as? JsonArray)
        ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()
    Sheet(onDismiss, t.title ?: t.name, padded = false, full = false) {
        if (t.description.isNotBlank()) {
            Text(
                t.description,
                Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
                style = Type.body,
                color = av.fgMuted
            )
        }
        if (props.isNotEmpty()) GroupHeading("Inputs")
        props.forEach { (name, p) -> ToolInput(name, p as? JsonObject, name in required) }
        if (onUse != null) {
            ButtonRow(Modifier.padding(top = Tokens.sp8)) {
                Button("Add to chat", {
                    onDismiss()
                    onUse()
                }, Modifier.weight(1f), variant = ButtonVariant.Filled, fill = true)
            }
        }
    }
}

@Composable
private fun ToolInput(name: String, input: JsonObject?, required: Boolean) {
    val words = { key: String -> (input?.get(key) as? JsonPrimitive)?.contentOrNull }
    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            Text(name, style = Mono, color = av.fg)
            val type = metaLine(words("type"), if (required) "required" else null)
            if (type.isNotEmpty()) Text(type, style = Type.caption, color = av.fgMuted)
        }
        words("description")?.let { Text(it, style = Type.footnote, color = av.fgMuted) }
    }
}
