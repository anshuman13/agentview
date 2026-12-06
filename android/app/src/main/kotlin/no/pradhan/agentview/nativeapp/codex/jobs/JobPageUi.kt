package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.app.askCodex
import no.pradhan.agentview.nativeapp.app.mcpProbe
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.meetings.markSegments
import no.pradhan.agentview.nativeapp.codex.meetings.matchLabel
import no.pradhan.agentview.nativeapp.codex.meetings.stepMatch
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.wiki.agoText
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import androidx.compose.foundation.layout.Row as LayoutRow

// The job page's sheets other than Edit (which survives a rotation): one at a time.
private const val TASKS_SHOWN = 5

private enum class JobSheet { Schedule, Tools, Repo, Account, Provider }

@Composable
fun JobPageView(
    hub: Hub,
    st: CodexState,
    job: Row,
    now: Long,
    actions: TaskActions,
    startEditing: Boolean,
    onTask: (Row) -> Unit
) {
    val runs = remember(st.runs, job.key) { runsOf(st.runs, job) }
    val tasks = remember(st.items, job.key, job.str("name")) { tasksOf(st.items, job) }
    var runsOpen by rememberSaveable(job.key) { mutableStateOf(false) }
    var editing by rememberSaveable(job.key) { mutableStateOf(startEditing) }
    var sheet by remember(job.key) { mutableStateOf<JobSheet?>(null) }
    var probe by remember(job.key) { mutableStateOf<List<McpServer>?>(null) }
    var probeFailed by remember(job.key) { mutableStateOf(false) }
    LaunchedEffect(job.key) {
        runCatching { hub.mcpProbe(false) }.onSuccess { probe = it }.onFailure { probeFailed = true }
    }
    LazyColumn(Modifier.fillMaxWidth()) {
        item { JobHead(hub, actions, job, runs, now) { editing = true } }
        item { SectionHeader("Prompt") }
        item {
            Group {
                Text(
                    job.str("prompt")?.ifEmpty {
                        null
                    } ?: "No prompt",
                    Modifier.fillMaxWidth().clickable {
                        editing = true
                    }.padding(horizontal = Tokens.listPad, vertical = Tokens.sp5),
                    style = Type.body,
                    color = av.fg
                )
            }
        }
        item {
            JobSettings(hub, job, runs, st, probe.orEmpty().map { it.name }, now, { sheet = it }) { runsOpen = true }
            jobFootnotes(job).forEach { Footnote(it) }
        }
        jobTasksSection(job, tasks, now, onTask)
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    if (editing) JobEditSheet(actions, job) { editing = false }
    JobPageSheet(hub, actions, job, sheet, probe, probeFailed) { sheet = null }
    val ask: ((Row, String) -> Unit)? = if (hub.readOnly) {
        null
    } else {
        (
            { r, output ->
                runsOpen = false
                hub.askCodex(runAsk(jobName(job), r.long("started_at") ?: 0L, output), job.profile)
            }
            )
    }
    if (runsOpen) RunsSheet(runs, now, { hub.notice.value = it }, ask) { runsOpen = false }
}

// The name, the account header with the state badge, Run now and the More menu.
@Composable
private fun JobHead(hub: Hub, actions: TaskActions, job: Row, runs: List<Row>, now: Long, onEdit: () -> Unit) {
    val state = jobState(job, runs, now)
    val canRun = canRunNow(job, runs, now)
    Text(jobName(job), Modifier.padding(start = Tokens.sp8, end = Tokens.sp4, top = Tokens.sp4), style = Type.title)
    SectionHeader("${profileLabel(job.profile)} account", action = {
        if (state != null) StateBadge(state)
        Button("Run now", {
            runJobNow(hub, actions, job)
        }, variant = ButtonVariant.Filled, size = ButtonSize.Sm, icon = "play", enabled = canRun && !hub.readOnly)
        MoreButton { close -> JobMenu(hub, actions, job, canRun, close, onEdit = onEdit) }
    })
}

// When, Repo, Provider, Account, Quiet, Allowed tools and Runs; the pickers are off in readonly mode.
@Composable
private fun JobSettings(
    hub: Hub,
    job: Row,
    runs: List<Row>,
    st: CodexState,
    servers: List<String>,
    now: Long,
    open: (JobSheet) -> Unit,
    onRuns: () -> Unit
) {
    val fields = jobFields(job)

    @Composable fun Pick(title: String, value: String, to: JobSheet) =
        ListRow(
            title,
            value,
            onClick = if (hub.readOnly) {
                null
            } else {
                (
                    {
                        open(to)
                    }
                    )
            },
            trailing = if (hub.readOnly) null else ({ Chevron() })
        )
    Group(Modifier.padding(top = Tokens.sp4)) {
        Pick("When", jobMeta(job, runs, st.paused, now), JobSheet.Schedule)
        Hairline()
        Pick("Repo", repoLabel(job.str("repo")) ?: "None", JobSheet.Repo)
        Hairline()
        if (fields.provider) {
            Pick("Provider", providerLabel(jobProvider(job)), JobSheet.Provider)
            Hairline()
        }
        if (fields.account) {
            Pick("Account", accountLine(job), JobSheet.Account)
            Hairline()
        }
        if (fields.quiet) {
            ListRow(
                "Only push when it found something",
                "A reply starting with NOTHING NEW is kept in the runs but not pushed",
                toggle = Toggle(
                    job.long("quiet") == 1L
                ) {
                    hub.codex.update(job, mapOf("quiet" to if (it) 1 else 0))
                }
            )
            Hairline()
        }
        if (fields.tools) {
            Pick("Allowed tools", toolsLine(job, servers), JobSheet.Tools)
            Hairline()
        }
        val latest = runs.firstOrNull()
        if (latest == null) {
            ListRow("Runs", "Not run yet")
        } else {
            ListRow("Runs", runTime(latest, now), onClick = onRuns, trailing = {
                RunStatus(latest.str("status") ?: "")
                Chevron()
            })
        }
    }
}

// The tasks the job added, the first few with Show all.
private fun LazyListScope.jobTasksSection(job: Row, tasks: List<Row>, now: Long, onTask: (Row) -> Unit) {
    if (tasks.isEmpty()) return
    item { SectionHeader("Tasks it added", tasks.size.toString()) }
    item {
        var allTasks by rememberSaveable(job.key) { mutableStateOf(false) }
        Group {
            (if (allTasks) tasks else tasks.take(TASKS_SHOWN)).forEachIndexed { i, t ->
                if (i > 0) Hairline()
                ListRow(
                    shownTitle(
                        t
                    ),
                    listOfNotNull(
                        if (t.status == "done") "Done" else null,
                        agoText(t.madeAt, now)
                    ).joinToString(" · "),
                    strike = t.status == "done",
                    onClick = {
                        onTask(t)
                    }
                )
            }
        }
        if (!allTasks && tasks.size > TASKS_SHOWN) {
            Button("Show all ${tasks.size}", {
                allTasks = true
            }, Modifier.padding(start = Tokens.listPad), variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        }
    }
}

@Composable
private fun JobPageSheet(
    hub: Hub,
    actions: TaskActions,
    job: Row,
    sheet: JobSheet?,
    probe: List<McpServer>?,
    probeFailed: Boolean,
    onDismiss: () -> Unit
) {
    when (sheet) {
        JobSheet.Schedule -> JobScheduleSheet(actions, job, onDismiss)
        JobSheet.Tools -> JobToolsSheet(hub, job, probe, probeFailed, onDismiss)
        JobSheet.Repo -> JobRepoSheet(hub, job, onDismiss)
        JobSheet.Account -> JobAccountSheet(hub, job, onDismiss)
        JobSheet.Provider -> JobProviderSheet(hub, job, onDismiss)
        null -> {}
    }
}

@Composable
private fun RunStatus(status: String) = when (status) {
    "ok" -> Badge("Succeeded", BadgeTone.Done)
    "running" -> Badge("Running", BadgeTone.Running)
    else -> Badge("Failed", BadgeTone.Failed)
}

@Composable
private fun RunsSheet(
    runs: List<Row>,
    now: Long,
    say: (String) -> Unit,
    ask: ((Row, String) -> Unit)?,
    onDismiss: () -> Unit
) {
    val shown = runs.take(10)
    var open by remember { mutableStateOf(shown.firstOrNull()?.id) }
    val clip = LocalClipboardManager.current
    Sheet(onDismiss, "Runs", padded = false, count = shown.size.toString()) {
        Group {
            shown.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                val output = r.str("output")?.ifEmpty { null }
                val expanded = output != null && open == r.id
                ListRow(
                    runTime(r, now) ?: "Run",
                    runMeta(r).ifEmpty { null },
                    onClick = if (output != null) ({ open = if (expanded) null else r.id }) else null,
                    trailing = {
                        RunStatus(r.str("status") ?: "")
                        if (output != null) Chevron()
                    }
                )
                if (expanded && output != null) {
                    LayoutRow(
                        Modifier.padding(start = Tokens.sp4),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                    ) {
                        Button("Copy output", {
                            clip.setText(AnnotatedString(output))
                            say("Output copied")
                        }, variant = ButtonVariant.Plain, size = ButtonSize.Sm, icon = "copy")
                        if (ask != null) {
                            Button("Ask Claude", {
                                ask(r, output)
                            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm, icon = "sparkle")
                        }
                    }
                    if (i == 0) {
                        SearchedOutput(output)
                    } else {
                        Markdown(output, OutputPad)
                    }
                }
            }
        }
    }
}

private val OutputPad = Modifier.padding(start = Tokens.sp8, end = Tokens.sp8, bottom = Tokens.sp6)

// The latest run's output with a search, as the meeting transcript has: every match marked, Previous and Next bring the current one into view.
// A blank query shows the output as Markdown.
@Composable
private fun SearchedOutput(output: String) {
    var query by remember { mutableStateOf("") }
    var cur by remember { mutableStateOf(-1) }
    val lines = remember(output, query) {
        queryWords(query).let { words -> output.lines().map { markSegments(it, words) } }
    }
    val starts = lines.runningFold(0) { n, line -> n + line.count { it.hit } }
    val count = starts.last()
    val views = remember(lines.size) { List(lines.size) { BringIntoViewRequester() } }
    val scope = rememberCoroutineScope()
    fun step(dir: Int) {
        val n = stepMatch(cur, dir, count)
        cur = n
        scope.launch { views[starts.indexOfLast { it <= n }].bringIntoView() }
    }
    SearchField(query, {
        query = it
        cur = -1
    }, "Search output")
    if (query.isNotBlank()) {
        LayoutRow(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(matchLabel(count), Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
            IconBtn("arrow-up", "Previous match", { step(-1) }, enabled = count > 0)
            IconBtn("arrow-down", "Next match", { step(1) }, enabled = count > 0)
        }
    }
    if (query.isBlank()) return Markdown(output, OutputPad)
    val soft = SpanStyle(background = av.accentSoft)
    val strong = SpanStyle(background = av.primaryContainer, color = av.onPrimaryContainer)
    Column(OutputPad) {
        lines.forEachIndexed { i, line ->
            var k = 0
            val shown = buildAnnotatedString {
                for (s in line) if (s.hit) {
                    withStyle(if (starts[i] + k++ == cur) strong else soft) {
                        append(s.text)
                    }
                } else {
                    append(s.text)
                }
            }
            Text(shown, Modifier.bringIntoViewRequester(views[i]), style = Type.body, color = av.fg)
        }
    }
}
