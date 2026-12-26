package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Connector
import no.pradhan.agentview.nativeapp.net.ConnectorGroup
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.McpTool
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.isoMillis
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.Instant

// shared/protocol.ts Deploy types.
@Serializable data class DeployRecord(
    val id: Long = 0,
    val sha: String = "",
    val ref: String = "",
    val state: String = "",
    val description: String = "",
    val at: String = "",
    val by: String = "",
    val url: String = ""
)

@Serializable data class DeployEnv(
    val name: String,
    val label: String = name,
    val production: Boolean = false,
    val defaultBranchOnly: Boolean = false,
    val deployed: DeployRecord? = null,
    val latest: DeployRecord? = null,
    val rollbackTo: DeployRecord? = null,
    val skipped: List<String> = emptyList(),
    val history: List<DeployRecord> = emptyList(),
    val changes: List<DeployChange> = emptyList()
)

@Serializable data class DeployChange(val title: String = "", val by: String = "", val at: String = "")

@Serializable data class DeployVersion(
    val ref: String,
    val sha: String,
    val question: String,
    val detail: String = ""
)

@Serializable data class DeployHead(val sha: String = "", val branch: String = "")

@Serializable data class DeployStatus(
    val apps: List<String> = emptyList(),
    val app: String = "",
    val repo: String = "",
    val serviceUrl: String = "",
    val head: DeployHead = DeployHead(),
    val envs: List<DeployEnv> = emptyList()
)

@Serializable data class DeployJob(
    val id: String = "",
    val lines: List<String> = emptyList(),
    val done: Boolean = false,
    val ok: Boolean = false,
    val url: String = ""
)

fun parseDeploy(body: String): DeployStatus = protocolJson.decodeFromString(DeployStatus.serializer(), body)
fun parseDeployVersion(body: String): DeployVersion =
    protocolJson.decodeFromString(DeployVersion.serializer(), body)
fun parseDeployJob(body: String): DeployJob = protocolJson.decodeFromString(DeployJob.serializer(), body)

private const val SHORT_SHA_LENGTH = 7

fun shortSha(sha: String) = sha.take(SHORT_SHA_LENGTH)

fun envMeta(env: DeployEnv, s: DeployStatus, now: Long): String {
    val d = env.deployed ?: return "Nothing deployed"
    return "${d.ref.ifEmpty { s.head.branch }} · ${agoShort(isoMillis(d.at), now, " ago")}" +
        (if (d.by.isNotEmpty()) " by ${d.by}" else "") + (if (d.sha == s.head.sha) " · up to date" else "")
}

fun envBadge(env: DeployEnv): Pair<String, BadgeTone>? {
    val latest = env.latest ?: return null
    val state = latest.state
    if (state.isEmpty() || state == "inactive" || (latest.id == env.deployed?.id && state == "success")) return null
    return when (state) {
        "success" -> "Deployed" to BadgeTone.Done
        "failure", "error" -> "Failed" to BadgeTone.Failed
        else -> "Deploying" to BadgeTone.Running
    }
}

private fun versionDay(at: Long, now: Long): String {
    val year = { t: Long -> Instant.ofEpochMilli(t).atZone(codexZone).year }
    return dayLabel(at) + if (year(at) == year(now)) "" else " ${year(at)}"
}

// "Put back 6 Jan", with the time where the version that runs now is of the same day.
fun putBack(to: Long, runs: Long, now: Long) =
    "Put back ${versionDay(to, now)}" + if (dayStart(to) == dayStart(runs)) " ${clock(to)}" else ""

// Which versions are left out because they were taken back, for the question.
fun leftOut(skipped: List<Long>, now: Long) = when (skipped.size) {
    0 -> ""
    1 -> "The version of ${versionDay(skipped[0], now)} was taken back once, so it is left out."
    else -> "${skipped.size} versions were taken back once, so they are left out."
}

fun deployWarning(env: DeployEnv) = when {
    env.production -> "This is a production environment."
    env.defaultBranchOnly -> "Only the default branch deploys here."
    else -> null
}

// `sha` is the commit the question showed: the server sends no other.
fun deployBody(app: String, env: String, v: DeployVersion) = buildJsonObject {
    put(
        "app",
        app
    )
    put("env", env)
    put("ref", v.ref)
    put("sha", v.sha)
}.toString()
fun rollbackBody(app: String, env: String, sha: String) = buildJsonObject {
    put(
        "app",
        app
    )
    put("env", env)
    put("sha", sha)
}.toString()

// connector and source: a provider's own app (Codex's ChatGPT apps) and the group it is listed under.
data class McpRow(
    val server: McpServer,
    val live: Boolean = false,
    val account: String? = null,
    val connector: Connector? = null,
    val source: String? = null
) {
    val name get() = server.name
    val status get() = server.status
}

fun parseMcp(body: String): List<McpServer> = protocolJson.decodeFromString(
    kotlinx.serialization.builtins.ListSerializer(McpServer.serializer()),
    body
)

fun mergeMcp(probed: List<McpServer>, live: List<McpServer>): List<McpRow> {
    val rows = probed.map { McpRow(it) }.toMutableList()
    for (m in live) {
        val i = rows.indexOfFirst { it.name == m.name }
        if (i >= 0) {
            val p = rows[i].server
            rows[i] = McpRow(
                m.copy(
                    scope = p.scope ?: m.scope,
                    tools = if (m.tools?.any {
                            it.description.isNotEmpty()
                        } == true
                    ) {
                        m.tools
                    } else {
                        p.tools ?: m.tools
                    },
                    ms = m.ms ?: p.ms, command = m.command ?: p.command, env = m.env ?: p.env
                ),
                live = true
            )
        } else {
            rows += McpRow(m, live = true)
        }
    }
    return rows
}

fun mcpState(r: McpRow): Pair<String, BadgeTone> = when {
    r.status == "needs-auth" && !r.live && r.account == null && r.connector == null ->
        "OAuth via Claude" to BadgeTone.Quiet
    else -> when (r.status) {
        "connected" -> "Connected" to BadgeTone.Done
        "failed" -> "Failed" to BadgeTone.Failed
        "needs-auth" -> "Needs login" to BadgeTone.Waiting
        "pending" -> "Connecting" to BadgeTone.Waiting
        "disabled" -> "Disabled" to BadgeTone.Quiet
        "off" -> "Off" to BadgeTone.Quiet
        "probing" -> "Checking" to BadgeTone.Waiting
        else -> r.status to BadgeTone.Quiet
    }
}

fun mcpShortName(name: String) = name.removePrefix("claude.ai ")

private fun splitMcpName(name: String): String {
    val i = name.indexOfFirst { it == '_' || it == '-' }
    return if (i > 0) name.substring(0, i) else name
}

fun mcpGroupKey(r: McpRow) = splitMcpName(r.name)
fun mcpHideKey(name: String) = "hide:${splitMcpName(name)}"
fun mcpHideKey(r: McpRow) = mcpHideKey(r.name)

fun mcpScope(scope: String?): Pair<String, String> = when (scope) {
    "user" -> "Your servers" to "~/.claude.json"
    "project" -> "This repo" to ".mcp.json"
    "local" -> "This folder" to "~/.claude.json · project entry"
    "codex" -> "Codex config" to "~/.codex/config.toml"
    "claudeai" -> "Claude.ai connectors" to "claude.ai settings"
    "plugin" -> "Plugins" to "Claude Code plugins"
    null -> "Other" to ""
    else -> scope.replaceFirstChar { it.uppercase() } to ""
}

data class McpSections(val work: List<McpRow>, val personal: List<McpRow>, val hidden: List<McpRow>)

fun mcpSections(rows: List<McpRow>, groups: Map<String, String>): McpSections {
    val sorted = rows.sortedBy { it.name.lowercase() }
    val (hidden, shown) = sorted.partition { groups[mcpHideKey(it)] == "hidden" }
    val personal = { r: McpRow -> if (r.account != null) r.account == "main" else groups[mcpGroupKey(r)] == "personal" }
    return McpSections(shown.filterNot(personal), shown.filter(personal), hidden)
}

val MCP_STATUS_GROUPS = listOf("Connected", "Needs login", "Failed", "Off")

fun mcpStatusGroup(r: McpRow) = when (r.status) {
    "connected", "pending", "probing" -> "Connected"
    "needs-auth" -> "Needs login"
    "failed" -> "Failed"
    else -> "Off"
}

// The filter menu (web McpFilter): Show is all, connected, not-connected or hidden; Source is "servers", an account id,
// "apps" or "all".
data class McpFilter(val show: String = "all", val where: String = "all")
data class McpMenu(val show: List<Pair<String, Int>>, val where: List<Pair<String, Int>>)

val MCP_SHOWS = listOf(
    "all" to "All servers",
    "connected" to "Connected",
    "not-connected" to "Not connected",
    "hidden" to "Hidden"
)
private val MCP_WHERES get() = listOf("servers") + ACCOUNT_LABEL.keys + "apps"

fun mcpWhere(r: McpRow) = when {
    r.server.type == "claudeai" && r.account != null -> r.account
    r.connector != null -> "apps"
    else -> "servers"
}
fun mcpWhereLabel(
    w: String
) = when (w) { "all" -> "All sources"
    "servers" -> "Configured servers"
    "apps" -> "Apps"
    else -> ACCOUNT_LABEL[w] ?: w }

// The Type and Source of a row, like Claude's Connectors page (web typeOf, tagOf, sourceOf).
fun mcpType(r: McpRow): String {
    val web = r.connector != null || r.server.type in listOf("claudeai", "http", "sse") ||
        r.server.command?.startsWith("http") == true
    return if (web) "Web" else "Local"
}
fun mcpTag(
    r: McpRow
) = when (r.server.scope) { "plugin" -> "Plugin"
    "project" -> "Repo"
    "local" -> "Folder"
    "codex" -> "Codex"
    else -> null }
fun mcpSource(
    r: McpRow
) = r.source ?: if (r.server.type == "claudeai") {
    r.account?.let {
        ACCOUNT_LABEL[it] ?: it
    } ?: "Claude.ai"
} else {
    mcpScope(r.server.scope).first
}

private fun mcpShows(r: McpRow, show: String, hidden: Boolean) =
    if (show == "hidden") {
        hidden
    } else {
        !hidden && (show == "all" || (show == "connected") == (mcpStatusGroup(r) == "Connected"))
    }

// The rows the filter lets through, by name; the same name from several accounts follows the Source order.
fun mcpList(rows: List<McpRow>, f: McpFilter, isHidden: (McpRow) -> Boolean): List<McpRow> {
    val order = MCP_WHERES
    return rows.filter { mcpShows(it, f.show, isHidden(it)) && (f.where == "all" || mcpWhere(it) == f.where) }
        .sortedWith(compareBy({ mcpShortName(it.name).lowercase() }, { order.indexOf(mcpWhere(it)) }))
}

// The phone's order: the servers that need you (a login or a failure) first, else as mcpList has them.
fun mcpNeedsFirst(rows: List<McpRow>) = rows.sortedBy { !mcpNeedsYou(it) }

private fun mcpNeedsYou(r: McpRow) = mcpStatusGroup(r).let { it == "Needs login" || it == "Failed" }

// Menu counts: the Show items count the rows the Source lets through, and the other way round; empty sources are left
// out (web filterCounts).
fun mcpFilterCounts(rows: List<McpRow>, f: McpFilter, isHidden: (McpRow) -> Boolean) = McpMenu(
    MCP_SHOWS.map { (k) ->
        k to rows.count {
            mcpShows(it, k, isHidden(it)) && (f.where == "all" || mcpWhere(it) == f.where)
        }
    },
    (listOf("all") + MCP_WHERES).filter { k -> k == "all" || rows.any { mcpWhere(it) == k } }
        .map { k -> k to rows.count { mcpShows(it, f.show, isHidden(it)) && (k == "all" || mcpWhere(it) == k) } },
)

fun mcpValidFilter(f: McpFilter, menu: McpMenu) = McpFilter(
    if (MCP_SHOWS.any { it.first == f.show }) f.show else "all",
    if (menu.where.any { it.first == f.where }) f.where else "all",
)

// The counts of every row that is not hidden (web statusCounts).
data class McpCounts(val connected: Int, val total: Int, val needsYou: Int)

fun mcpStatusCounts(rows: List<McpRow>) = McpCounts(
    rows.count { mcpStatusGroup(it) == "Connected" },
    rows.size,
    rows.count(::mcpNeedsYou),
)

fun mcpGroupBody(service: String, group: String) = buildJsonObject {
    put(
        "service",
        service
    )
    put("group", group)
}.toString()

fun mcpSlug(server: String) = server.replace(Regex("[^A-Za-z0-9_-]"), "_")

fun mcpCalls(events: List<ChatEvent>): Map<String, Pair<Int, Int>> {
    val failed = events.filter { it.kind == "tool_result" && it.isError }.map { it.toolUseId }.toSet()
    return events.filter { it.kind == "tool_use" && it.name.startsWith("mcp__") && !it.name.endsWith("__set_status") }
        .groupBy { it.name.split("__")[1] }
        .mapValues { (_, uses) -> uses.size to uses.count { it.id in failed } }
}

// Dot for a row (web dotTone): connecting and checking rows pulse, the rest follow their state.
fun mcpDot(r: McpRow): DotState = if (r.status == "pending" || r.status == "probing") {
    DotState.Busy
} else {
    when (mcpState(r).second) {
        BadgeTone.Done -> DotState.Ok
        BadgeTone.Failed -> DotState.Bad
        BadgeTone.Waiting -> DotState.Warn
        else -> DotState.Faint
    }
}

// One line under the name (web rowNote): the error or reason when not connected; connected rows need none, their
// section says where they come from.
fun mcpNote(r: McpRow): String? = when {
    r.status == "failed" && r.server.error != null -> r.server.error
    r.status != "connected" -> mcpState(r).first
    else -> null
}

// A row matches when every word of the query is in its name, account, Type or Source, or its status note.
fun mcpMatches(r: McpRow, query: String): Boolean {
    val text = listOfNotNull(
        r.name,
        r.account,
        mcpSource(r),
        mcpType(r),
        mcpTag(r),
        mcpNote(r)
    ).joinToString(" ").lowercase()
    return query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.all { text.contains(it) }
}

fun mcpToolCount(r: McpRow): String? = r.server.tools?.let { if (it.isEmpty()) "No tools" else plural(it.size, "tool") }

fun mcpUsage(r: McpRow, calls: Pair<Int, Int>?): String? = listOfNotNull(
    r.server.ms?.let { "$it ms" },
    calls?.let { (n, e) -> plural(n, "call") + if (e > 0) " · ${plural(e, "error")}" else "" },
).joinToString(" · ").ifEmpty { null }

fun mcpReconnectCmd(name: String) = buildJsonObject {
    put("type", "mcp_reconnect")
    put("name", name)
}.toString()
fun mcpToggleCmd(name: String, enabled: Boolean) = buildJsonObject {
    put(
        "type",
        "mcp_toggle"
    )
    put("name", name)
    put("enabled", enabled)
}.toString()
fun mcpStatusCmd() = buildJsonObject { put("type", "mcp_status") }.toString()

const val CONNECTORS_URL = "https://claude.ai/customize/connectors"

// web openConnectors: the work accounts are signed in to claude.ai in Chrome on the Mac, the personal one in Firefox.
fun connectorsBrowser(account: String?) = if (account != null && account != "main") "Chrome" else "Firefox"
fun openConnectorsBody(account: String?) = buildJsonObject {
    put("url", CONNECTORS_URL)
    put("browser", connectorsBrowser(account).lowercase())
}.toString()
fun mcpAuthUrl(body: String): String? = runCatching {
    protocolJson.parseToJsonElement(
        body
    ).jsonObject["authUrl"]?.jsonPrimitive?.contentOrNull
}.getOrNull()

fun parseConnectorGroups(body: String): List<ConnectorGroup> = protocolJson.decodeFromString(
    ListSerializer(ConnectorGroup.serializer()),
    body
)
fun connectorToggleBody(id: String, enabled: Boolean) = buildJsonObject {
    put(
        "id",
        id
    )
    put("enabled", enabled)
}.toString()
fun connectorToggled(
    body: String
) = runCatching {
    protocolJson.parseToJsonElement(body).jsonObject["ok"]?.jsonPrimitive?.booleanOrNull
}.getOrNull() == true

// The provider's connector groups as rows (web connectorRows): a Claude account's claude.ai connectors, or a provider's
// own apps (Codex's ChatGPT apps).
fun connectorRows(groups: List<ConnectorGroup>): List<McpRow> = groups.flatMap { g ->
    g.connectors.map { c ->
        if (g.account != null) {
            McpRow(McpServer(c.id, c.status, type = "claudeai"), account = g.account)
        } else {
            McpRow(McpServer(c.name, c.status, type = "app"), connector = c, source = g.label)
        }
    }
}

fun mcpWithGroups(rows: List<McpRow>, account: String?, groups: List<ConnectorGroup>): List<McpRow> {
    val mine = rows.map { if (it.server.type == "claudeai" && account != null) it.copy(account = account) else it }
    val other = connectorRows(
        groups
    ).filter { o ->
        (o.account == null || o.account != account) && mine.none {
            it.name == o.name && it.account == o.account
        }
    }
    return mine + other
}

fun mcpLoggedInSince(live: List<McpServer>, account: String?, groups: List<ConnectorGroup>): List<String> {
    val loggedIn = groups.filter {
        it.account == account
    }.flatMap { it.connectors }.filter { it.status == "connected" }.map { it.id }.toSet()
    return live.filter { it.type == "claudeai" && it.status == "needs-auth" && it.name in loggedIn }.map { it.name }
}

fun mcpKey(r: McpRow) = r.name + "\n" + (r.account ?: "")

// What the setup button asks the chat's agent for.
fun setupPrompt(kind: String, repo: String, mcpCommand: String) = when (kind) {
    "deploy" -> "Set up deploys for $repo: add a .deploy/app.yaml that names the app and its environments."
    else -> "Help me add an MCP server: run `$mcpCommand` with the right arguments, then check the list again."
}

// Claude's connector page splits tools into Interactive and Read-only; a server without read-only hints keeps one Tools
// list (web toolGroups).
fun mcpToolGroups(tools: List<McpTool>): List<Pair<String, List<McpTool>>> =
    if (tools.none { it.readOnly }) {
        listOf("Tools" to tools)
    } else {
        listOf(
            "Interactive tools" to tools.filter { !it.readOnly },
            "Read-only tools" to tools.filter { it.readOnly }
        ).filter { it.second.isNotEmpty() }
    }

// web noMatchText: Claude's no-results line under the toolbar.
fun mcpNoMatchText(
    query: String
) = if (query.isNotBlank()) "No results match \u201c${query.trim()}\u201d" else "No servers match these filters"
