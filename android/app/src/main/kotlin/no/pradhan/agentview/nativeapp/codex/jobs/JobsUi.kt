package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Badge
import io.github.anshuman13.tilework.BadgeTone
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.Group
import io.github.anshuman13.tilework.Hairline
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuSeparator
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.mcpProbe
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ops.mcpHideKey
import no.pradhan.agentview.nativeapp.ops.mcpScope

@Composable
internal fun StateBadge(state: JobState) = when (state) {
    JobState.Running -> Badge("Running", BadgeTone.Running)
    JobState.Queued -> Badge("Waiting", BadgeTone.Waiting)
    JobState.Failed -> Badge("Failed", BadgeTone.Failed)
    JobState.Off -> Badge("Skipped", BadgeTone.Quiet)
}

fun toggleJob(hub: Hub, j: Row, on: Boolean) = hub.codex.update(
    j,
    mapOf("enabled" to if (on) 1 else 0, "next_run_at" to null)
)

fun runJobNow(hub: Hub, actions: TaskActions, j: Row) {
    if (hub.codex.update(j, mapOf("next_run_at" to System.currentTimeMillis()))) actions.say("Starts within a minute")
}

internal fun deleteJob(actions: TaskActions, j: Row) = actions.change(
    j,
    mapOf("deleted" to true),
    "Deleted ${jobName(j)}"
)

class McpProbe(val servers: List<McpServer>? = null, val failed: Boolean = false) {
    val names get() = servers.orEmpty().map { it.name }
}

@Composable
internal fun rememberMcpProbe(hub: Hub): McpProbe {
    var probe by remember(hub) { mutableStateOf(McpProbe()) }
    LaunchedEffect(hub) {
        probe = attempt { hub.mcpProbe(false) }.fold({ McpProbe(it) }, { McpProbe(failed = true) })
    }
    return probe
}

// Chrome, each MCP server, then any other saved entry; a tap adds or
// removes it.
@Composable
internal fun JobToolsSheet(
    hub: Hub,
    tools: String,
    probe: McpProbe,
    onTools: (String?) -> Unit,
    onDismiss: () -> Unit
) {
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    val picked = toolIds(tools)
    val toggle = { id: String -> onTools(toggleConnector(tools, id).ifEmpty { null }) }
    val shown = probe.servers.orEmpty().filter { groups[mcpHideKey(it.name)] != "hidden" }
    val known = listOf("browser") + shown.map { mcpToolId(it.name) }
    Sheet(onDismiss, "Allowed tools", padded = false) {
        Group {
            ChoiceRow("Chrome", checked = "browser" in picked, onClick = { toggle("browser") })
            if (probe.servers == null && !probe.failed) {
                Hairline()
                ListRow("Loading servers…", muted = true)
            }
            shown.forEach { s ->
                Hairline()
                ChoiceRow(
                    s.name,
                    mcpScope(s.scope).first,
                    checked = mcpToolId(s.name) in picked,
                    onClick = { toggle(mcpToolId(s.name)) }
                )
            }
            picked.filter { it !in known }.forEach { id ->
                Hairline()
                ChoiceRow(
                    id,
                    checked = true,
                    onClick = { toggle(id) }
                )
            }
        }
        if (probe.failed) Footnote("Could not load the MCP servers")
        Footnote(
            "Connectors it may use beyond reading, with no one watching. Chrome is Mekk's own browser; " +
                "a server lets it use every tool that server has."
        )
    }
}

// The main checkouts by name, then None; a tap sets the job's repo.
@Composable
internal fun JobRepoSheet(hub: Hub, j: Row, onDismiss: () -> Unit) {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val repos = remember(ws.repos) { ws.repos.filter { it.branch.isNotEmpty() }.sortedBy { it.name.lowercase() } }
    val set = { repo: String? ->
        hub.codex.update(j, mapOf("repo" to repo))
        onDismiss()
    }
    LaunchedEffect(Unit) { hub.refreshWorkspace() }
    Sheet(onDismiss, "Repo") {
        if (repos.isEmpty()) {
            EmptyState(
                "No repos found",
                hint = "Repos come from the Mac's work folders",
                icon = "repo"
            )
        }
        Group {
            repos.forEach { r ->
                ChoiceRow(
                    r.name,
                    checked = r.cwd == j.str("repo"),
                    onClick = { set(r.cwd) }
                )
                Hairline()
            }
            ChoiceRow("None", checked = j.str("repo") == null, onClick = { set(null) })
        }
    }
}

// Auto, then each account by its label.
@Composable
internal fun JobAccountSheet(
    profile: String,
    account: String?,
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit
) {
    val picked = knownAccount(account)
    val set = { to: String? ->
        onPick(to)
        onDismiss()
    }
    Sheet(onDismiss, "Account", padded = false) {
        Group {
            ChoiceRow(
                "Auto",
                ACCOUNT_LABEL[profileAccount(profile)],
                checked = picked == null,
                onClick = { set(null) }
            )
            ACCOUNT_LABEL.forEach { (a, label) ->
                Hairline()
                ChoiceRow(
                    label,
                    checked = a == picked,
                    onClick = { set(a) }
                )
            }
        }
    }
}

// The enabled providers (and the current one); a tap sets the job's
// provider, Claude saved as null.
@Composable
internal fun JobProviderSheet(hub: Hub, j: Row, onDismiss: () -> Unit) {
    val current = jobProvider(j)
    val providers by hub.providers.collectAsStateWithLifecycle()
    val set = { p: String ->
        hub.codex.update(j, mapOf("provider" to p.takeIf { it != "claude" }))
        onDismiss()
    }
    Sheet(onDismiss, "Provider") {
        Group {
            providers.filter { it.enabled || it.id == current }.forEachIndexed { i, p ->
                if (i > 0) Hairline()
                ChoiceRow(
                    p.label,
                    checked = p.id == current,
                    onClick = { set(p.id) }
                )
            }
        }
    }
}

@Composable
internal fun Footnote(text: String) = Text(
    text,
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    style = Type.footnote,
    color = palette.fgMuted
)

@Composable
internal fun JobMenu(
    hub: Hub,
    actions: TaskActions,
    j: Row,
    canRun: Boolean?,
    close: () -> Unit,
    onEdit: (() -> Unit)? = null
) {
    val on = isEnabled(j)
    if (onEdit != null) {
        MenuItem("Edit", "edit", {
            close()
            onEdit()
        })
    }
    // Null where the page has its own Run now.
    if (canRun != null) {
        MenuItem("Run now", "play", {
            close()
            runJobNow(hub, actions, j)
        }, enabled = canRun && !hub.readOnly)
    }
    MenuItem(if (on) "Disable" else "Enable", if (on) "circle-slash" else "play", {
        close()
        toggleJob(hub, j, !on)
    })
    MenuSeparator()
    MenuItem("Delete", "trash", {
        close()
        deleteJob(actions, j)
    }, danger = true)
}
