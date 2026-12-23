package no.pradhan.agentview.nativeapp.app.menu

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.gitStatus
import no.pradhan.agentview.nativeapp.app.hub.mcpProbe
import no.pradhan.agentview.nativeapp.app.hub.pulls
import no.pradhan.agentview.nativeapp.app.hub.refreshMcpGroups
import no.pradhan.agentview.nativeapp.codex.overview.faultLine
import no.pradhan.agentview.nativeapp.codex.syncedAt
import no.pradhan.agentview.nativeapp.ops.mcpSections
import no.pradhan.agentview.nativeapp.ops.mergeMcp
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.disabledRow
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

// The tools of the open chat's project, the agents and the Status of Mordin, with a line only where something is up.
// Without the Mac only Status opens.
@Composable
fun ToolsScreen(hub: Hub, onBack: () -> Unit, go: (String) -> Unit, modifier: Modifier = Modifier) {
    val deploy by hub.deploy.collectAsStateWithLifecycle()
    val hidden by hub.hiddenFeatures.collectAsStateWithLifecycle()
    val offline by hub.shell.offline.collectAsStateWithLifecycle()
    val lines = if (offline) emptyMap() else rememberLines(hub)
    val status = statusLine(hub, offline)
    Column(modifier.fillMaxSize()) {
        PageHeader("Tools", onBack)
        if (offline) NoMac("These tools need it. Status still opens.", hub::retry)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            shownGroups(TOOLS, deploy, hidden).forEach { g ->
                ToolGroup(g, lines + (STATUS to status), { it == STATUS || !offline }, go)
            }
        }
    }
}

@Composable
private fun ToolGroup(
    g: MenuGroup,
    lines: Map<String, CharSequence?>,
    opens: (String) -> Boolean,
    go: (String) -> Unit
) {
    Text(
        g.label.orEmpty(),
        Modifier.padding(start = Tokens.listPad, top = Tokens.sp8, bottom = Tokens.sp4),
        style = Type.callout,
        color = av.fgMuted
    )
    Group {
        g.pages.forEachIndexed { i, p ->
            if (i > 0) Hairline(lead = true)
            ToolRow(p, lines[p.route], opens(p.route)) { go(p.route) }
        }
    }
}

@Composable
private fun ToolRow(p: MenuPage, line: CharSequence?, enabled: Boolean, onClick: () -> Unit) = ListRow(
    p.label,
    line,
    leading = { AvIcon(p.icon, null, Tokens.iconMd) },
    dense = true,
    modifier = if (enabled) Modifier else Modifier.disabledRow(),
    onClick = onClick.takeIf { enabled }
)

// Says on the page itself that the Mac does not answer, in place of the line over every page.
@Composable
internal fun NoMac(hint: String, onRetry: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(
        start = Tokens.listPad,
        top = Tokens.sp2,
        end = Tokens.listPad,
        bottom = Tokens.sp6
    ),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    Column(Modifier.weight(1f)) {
        Text("Can't reach the Mac", style = Type.body, color = av.fg)
        Text(hint, style = Type.meta, color = av.fgMuted)
    }
    Button("Try again", onRetry, variant = ButtonVariant.Filled)
}

// What is up in each tool, by route. One that cannot be read has no line; its own page says why.
@Composable
private fun rememberLines(hub: Hub): Map<String, String> {
    val chat by hub.store.state.select { it.shownId }
    val live by hub.store.state.select { it.session?.mcp.orEmpty() }
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { hub.refreshMcpGroups() }
    val (git, _) = rememberLoad(chat) { hub.gitStatus() }
    val (prs, _) = rememberLoad(chat) { hub.pulls(false) }
    val (mcp, _) = rememberLoad(chat) { hub.mcpProbe(false) }
    return remember(git.data, prs.data, mcp.data, live, groups) {
        val servers = mcpSections(mergeMcp(mcp.data.orEmpty(), live), groups).let { it.work + it.personal }
        listOf(
            CHANGES_ROUTE to changedLine(git.data?.files.orEmpty()),
            PULLS_ROUTE to reviewLine(prs.data.orEmpty()),
            MCP_ROUTE to serverLine(servers),
        ).mapNotNull { (route, line) -> line?.let { route to it } }.toMap()
    }
}

@Composable
private fun statusLine(hub: Hub, offline: Boolean): CharSequence? {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    WhileStarted(offline) {
        if (!offline) {
            hub.setup.look()
            hub.codex.sync()
        }
    }
    if (offline) return syncedAt(st.lastSync, System.currentTimeMillis())
    return faultLine(hub.setup.rows, st.scans)?.let { AnnotatedString(it, SpanStyle(color = av.err)) }
}
