package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.autopilot.AutopilotRow
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.replyQueue
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.ops.mcpHideKey
import no.pradhan.agentview.nativeapp.ops.mcpScope
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.TimeDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import androidx.compose.foundation.layout.Row as LayoutRow

private const val DAY_ABBR = 3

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

private fun deleteJob(actions: TaskActions, j: Row) = actions.change(
    j,
    mapOf("deleted" to true),
    "Deleted ${jobName(j)}"
)

@Composable
internal fun JobEditSheet(actions: TaskActions, j: Row, onDismiss: () -> Unit) {
    var name by remember(j.key) { mutableStateOf(j.str("name") ?: "") }
    var prompt by remember(j.key) { mutableStateOf(j.str("prompt") ?: "") }
    Sheet(onDismiss, "Edit job") {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            FieldLabel("Name")
            TextField(name, { name = it }, placeholder = "Job name", singleLine = true)
            FieldLabel("Prompt")
            TextField(prompt, { prompt = it }, placeholder = "What should it do?", minLines = 4)
            LayoutRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)
            ) {
                Button("Cancel", onDismiss, variant = ButtonVariant.Plain)
                Button("Save", {
                    val patch = jobEdits(j, name, prompt)
                    if (patch.isNotEmpty()) actions.change(j, patch, "Job updated")
                    onDismiss()
                }, variant = ButtonVariant.Filled)
            }
        }
    }
}

private val KINDS = listOf(
    "hourly" to "Every hour",
    "daily" to "Every day",
    "weekdays" to "Weekdays",
    "weekly" to "Once a week"
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun JobScheduleSheet(actions: TaskActions, j: Row, onDismiss: () -> Unit) {
    val s = parseSchedule(j.str("schedule"))
    var pickTime by remember { mutableStateOf(false) }
    val write = { kind: String, day: String, time: String ->
        actions.change(
            j,
            mapOf("schedule" to scheduleOf(kind, day, time), "next_run_at" to null),
            "Schedule changed"
        )
    }
    Sheet(onDismiss, "When") {
        Column(Modifier.padding(vertical = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            FieldLabel("How often")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                KINDS.forEach { (k, label) ->
                    Chip(
                        label,
                        { if (k != s.kind) write(k, s.day, s.time) },
                        on = k == s.kind
                    )
                }
                if (s.kind == "custom") Chip("Custom", null, on = true)
            }
            if (s.kind == "weekly") {
                FieldLabel("Day")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                    // Monday first, Sunday (0) last.
                    List(DAYS_PER_WEEK) { (it + 1) % DAYS_PER_WEEK }.forEach { i ->
                        Chip(
                            DAY_NAMES[i].take(DAY_ABBR),
                            { if (DAYS[i] != s.day) write("weekly", DAYS[i], s.time) },
                            on = DAYS[i] == s.day
                        )
                    }
                }
            }
            if (s.kind != "hourly" && s.kind != "custom") {
                FieldLabel("Time")
                FlowRow { Chip(s.time, { pickTime = true }, icon = "clock") }
            }
        }
    }
    if (pickTime) {
        TimeDialog(
            "Time",
            s.time.take(2).toInt(),
            s.time.takeLast(2).toInt(),
            "Set",
            "Cancel",
            { h, m ->
                pickTime = false
                write(s.kind, s.day, "%02d:%02d".format(h, m))
            },
            { pickTime = false },
            { pickTime = false }
        )
    }
}

// JobTools of web/src/hub/jobs/JobParts.tsx: Chrome, each MCP server, then any other saved entry; a tap adds or
// removes it.
@Composable
internal fun JobToolsSheet(hub: Hub, j: Row, probe: List<McpServer>?, failed: Boolean, onDismiss: () -> Unit) {
    val groups by hub.mcpGroups.collectAsStateWithLifecycle()
    val tools = j.str("tools") ?: ""
    val picked = toolIds(tools)
    val toggle = { id: String -> hub.codex.update(j, mapOf("tools" to toggleConnector(tools, id).ifEmpty { null })) }
    val shown = probe.orEmpty().filter { groups[mcpHideKey(it.name)] != "hidden" }
    val known = listOf("browser") + shown.map { mcpToolId(it.name) }
    Sheet(onDismiss, "Allowed tools") {
        Group {
            ChoiceRow("Chrome", checked = "browser" in picked, onClick = { toggle("browser") })
            if (probe == null && !failed) {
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
        if (failed) Footnote("Could not load the MCP servers")
        Footnote(
            "Connectors it may use beyond reading, with no one watching. Chrome is AgentView's own browser; " +
                "a server lets it use every tool that server has."
        )
    }
}

// JobRepo of web/src/hub/jobs/JobParts.tsx: the main checkouts by name, then None; a tap sets the job's repo.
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
        if (repos.isEmpty()) EmptyState("No repos found", "Repos come from the Mac's work folders", icon = "repo")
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

// JobAccount of web/src/hub/jobs/JobParts.tsx: Auto, then each account by its label; a tap sets the job's account.
@Composable
internal fun JobAccountSheet(hub: Hub, j: Row, onDismiss: () -> Unit) {
    val picked = pickedAccount(j)
    val set = { account: String? ->
        hub.codex.update(j, mapOf("account" to account))
        onDismiss()
    }
    Sheet(onDismiss, "Account") {
        Group {
            ChoiceRow(
                "Auto",
                ACCOUNT_LABEL[profileAccount(j.profile)],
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

// JobProvider of web/src/hub/jobs/JobParts.tsx: the enabled providers (and the current one); a tap sets the job's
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
    color = av.fgMuted
)

@Composable
internal fun JobMenu(
    hub: Hub,
    actions: TaskActions,
    j: Row,
    canRun: Boolean,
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
    MenuItem("Run now", "play", {
        close()
        runJobNow(hub, actions, j)
    }, enabled = canRun && !hub.readOnly)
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun JobsListPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    onAutopilot: () -> Unit,
    onNew: (Row) -> Unit,
    onOpen: (Row) -> Unit
) {
    val haptic = LocalHapticFeedback.current
    val add = { preset: JobPreset? ->
        newJob(
            profile ?: WORK,
            preset,
            System.currentTimeMillis()
        ).let { if (hub.codex.add(it)) onNew(it) }
    }
    val jobs = remember(st.jobs, profile) { jobsOf(st.jobs, profile) }
    val byJob = remember(st.runs) { runsByJob(st.runs) }
    val waiting = remember(
        st.items,
        profile,
        now / MINUTE_MS
    ) { replyQueue(split(st.items, profile, now).asks, profile, now).size }
    LazyColumn(Modifier.fillMaxWidth()) {
        if (!hub.readOnly) {
            item {
                Button(
                    "New job",
                    { add(null) },
                    Modifier.padding(start = Tokens.listPad, top = Tokens.sp4),
                    size = ButtonSize.Sm,
                    icon = "add"
                )
            }
        }
        item { AutopilotRow(hub, waiting, onAutopilot) }
        if (jobs.isEmpty()) {
            item {
                EmptyState(
                    "No jobs yet",
                    "A job runs a prompt on a schedule, can add tasks, and sends you the result",
                    icon = "history",
                    small = false,
                    hue = av.cJob
                )
            }
            if (!hub.readOnly) {
                item {
                    FlowRow(
                        Modifier.padding(horizontal = Tokens.listPad),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
                        verticalArrangement = Arrangement.spacedBy(Tokens.sp3)
                    ) {
                        JOB_PRESETS.values.forEach { p ->
                            Button(
                                p.name,
                                { add(p) },
                                size = ButtonSize.Sm,
                                icon = "sparkle"
                            )
                        }
                    }
                }
            }
        } else {
            item {
                Group {
                    jobs.forEachIndexed { i, j ->
                        if (i > 0) Hairline()
                        val own = byJob.of(j)
                        val state = jobState(j, own, now)
                        val menu = remember(j.key) { mutableStateOf(false) }
                        ListRow(
                            jobName(j),
                            listOfNotNull(
                                jobMeta(j, own, st.paused, now),
                                if (profile == null) profileLabel(j.profile) else null
                            ).joinToString(" · "),
                            lines = 1,
                            metaLines = 1,
                            onClick = { onOpen(j) },
                            onLongClick = {
                                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                menu.value = true
                            },
                            trailing = {
                                if (state != null) StateBadge(state)
                                MoreButton(
                                    expanded = menu
                                ) { close -> JobMenu(hub, actions, j, canRunNow(j, own, now), close) }
                            }
                        )
                    }
                }
            }
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}
