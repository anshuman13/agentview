package no.pradhan.agentview.nativeapp.ops

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.actOnPull
import no.pradhan.agentview.nativeapp.app.hub.fixPull
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.app.hub.pullDetail
import no.pradhan.agentview.nativeapp.app.hub.pulls
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.sessions.metaLine
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.Hint
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.color
import no.pradhan.agentview.nativeapp.ui.isoMillis
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.openLink
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.shownRows
import no.pradhan.agentview.nativeapp.ui.stateLine
import no.pradhan.agentview.nativeapp.workspace.Findings
import no.pradhan.agentview.nativeapp.workspace.lazyDiffFiles
import no.pradhan.agentview.nativeapp.workspace.patchRows
import no.pradhan.agentview.nativeapp.workspace.rememberDiffs
import no.pradhan.agentview.nativeapp.workspace.reviewPrPrompt

// Pull requests: the repo's open ones, each in one group, and the page of one with its review or merge.
@Composable
fun PullsScreen(hub: Hub, onBack: () -> Unit, initial: Int? = null) {
    val chat by hub.store.state.select { it.shownId }
    var fresh by remember { mutableStateOf(false) }
    val (load, reload) = rememberLoad(chat) {
        val was = fresh
        fresh = false
        hub.pulls(was)
    }
    val refresh = {
        fresh = true
        reload()
    }
    var open by rememberSaveable(chat) { mutableStateOf(initial) }
    val pr = load.data?.firstOrNull { it.number == open }
    TellPage { pullsText(load.data.orEmpty(), pr) }
    if (pr != null) {
        PullScreen(hub, pr, onBack = { if (initial != null) onBack() else open = null }, onChanged = refresh)
        return
    }
    var all by rememberSaveable(chat) { mutableStateOf(listOf<String>()) }
    val now = System.currentTimeMillis()

    Column(Modifier.fillMaxSize()) {
        PageHeader("Pull requests", onBack) {
            IconBtn("refresh", "Refresh", refresh, enabled = !load.busy)
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                val problem = ghProblem(load.error)
                val prs = load.data
                when {
                    problem != null -> item { GhProblemState(problem, refresh) }
                    prs == null || load.error.isNotEmpty() -> item { LoadState("the pull requests", load, refresh) }
                    prs.isEmpty() -> item { EmptyState("No open pull requests", small = false) }
                }
                if (problem == null) {
                    prGroups(prs.orEmpty()).forEach { g ->
                        itemGroup(
                            g.title,
                            g.prs,
                            key = { it.number },
                            open = g.title in all,
                            onOpen = { all += g.title },
                            start = Tokens.listPad
                        ) { p -> PrRow(p, now) { open = p.number } }
                    }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
}

@Composable
private fun GhProblemState(problem: GhProblem, onRetry: () -> Unit) = EmptyState(
    problem.title,
    problem.text + problem.cmd?.let { "\n$it" }.orEmpty(),
    small = false,
    action = { Button("Try again", onRetry) }
)

@Composable
private fun PrRow(pr: PullRequest, now: Long, onClick: () -> Unit) {
    val whose = if (pr.mine) "#${pr.number}" else pr.author
    ItemRow(
        pr.title,
        onClick,
        RowLead.None,
        line = prState(pr)?.let { (state, tone) -> stateLine(state, tone.color(), whose) } ?: whose,
        time = agoShort(isoMillis(pr.updatedAt), now)
    )
}

private fun pullsText(all: List<PullRequest>, open: PullRequest?) =
    pageText("Pull requests", open?.let { "#${it.number}" }) {
        if (open == null) {
            list("Pull requests", all.map { "#${it.number} ${it.title}" })
        } else {
            fact("Open pull request", "#${open.number} ${open.title}")
        }
    }

private class PullUi {
    var busy by mutableStateOf("")
    var confirm by mutableStateOf<Pair<String, () -> Unit>?>(null)
    var merging by mutableStateOf(false)
    var commenting by mutableStateOf(false)
    val idle get() = busy.isEmpty()
}

private class PullCtx(
    val hub: Hub,
    val pr: PullRequest,
    val ui: PullUi,
    private val reload: () -> Unit,
    private val onChanged: () -> Unit
) {
    fun act(label: String, path: String, body: String, done: () -> Unit = {}) {
        ui.busy = label
        hub.actOnPull(pr.number, path, body, "Could not $label") { ok ->
            ui.busy = ""
            if (ok) {
                done()
                reload()
                onChanged()
            }
        }
    }

    fun fix(check: PrCheck) {
        ui.busy = "fix"
        hub.fixPull(pr.number, check) { f ->
            ui.busy = ""
            f?.let { hub.newChat(cwd = it.cwd, text = it.text) }
        }
    }
}

@Composable
private fun PullScreen(hub: Hub, pr: PullRequest, onBack: () -> Unit, onChanged: () -> Unit) {
    BackHandler(onBack = onBack)
    val (load, reload) = rememberLoad(pr.number, pr.sha) { hub.pullDetail(pr.number) }
    val ui = remember { PullUi() }
    val c = PullCtx(hub, pr, ui, reload, onChanged)
    var text by rememberSaveable(pr.number) { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        PageHeader(pr.title, onBack, subtitle = {
            Text(
                metaLine("#${pr.number}", pr.author, if (pr.draft) "Draft" else null, updated(pr)),
                style = Type.subheadline,
                color = av.fgMuted
            )
        }) { PullMenu(c, load.data, onBack) }
        Box(Modifier.weight(1f)) { PageBody { PullBody(c, load, reload) } }
        if (!hub.readOnly) PullButtons(c, text) { text = "" }
    }
    if (ui.commenting) CommentForm(c, text, { text = it }) { ui.commenting = false }
    if (ui.merging) MergeSheet(c) { ui.merging = false }
    ui.confirm?.let { (title, run) ->
        ConfirmDialog(
            title,
            pr.title,
            title.substringBefore(' '),
            run,
            danger = false,
            onDismiss = { ui.confirm = null }
        )
    }
}

private fun updated(pr: PullRequest) = agoShort(isoMillis(pr.updatedAt), System.currentTimeMillis(), " ago")

@Composable
private fun PullMenu(c: PullCtx, d: PullRequestDetail?, onBack: () -> Unit) {
    val pr = c.pr
    val hub = c.hub
    val link = openLink()
    val fix = d?.let { fixPrPrompt(pr.number, it) }
    MoreButton { close ->
        MenuItem("Ask the agent to review", "sparkle", {
            close()
            hub.askChat(reviewPrPrompt(pr.number))
        })
        if (fix != null) {
            MenuItem("Fix in chat", "wrench", {
                close()
                hub.draftPrompt(fix)
                onBack()
            })
        }
        MenuItem("Check out ${pr.branch}", "git-branch", {
            close()
            c.act("checkout", "checkout", "{}")
        }, enabled = c.ui.idle)
        MenuItem("Open on GitHub", "link-external", {
            close()
            link(pr.url)
        })
        if (!pr.mine) {
            MenuItem("Merge", "git-merge", {
                close()
                c.ui.merging = true
            }, enabled = c.ui.idle)
        }
    }
}

// What I do with a pull request: merge my own, approve another's. A comment that is written goes with the approval.
@Composable
private fun PullButtons(c: PullCtx, text: String, clear: () -> Unit) = ButtonRow(
    Modifier.padding(vertical = Tokens.sp4)
) {
    val each = Modifier.weight(1f)
    Button("Comment", { c.ui.commenting = true }, each, enabled = c.ui.idle, fill = true)
    if (c.pr.mine) {
        Button(
            "Merge",
            { c.ui.merging = true },
            each,
            variant = ButtonVariant.Filled,
            enabled = c.ui.idle,
            fill = true
        )
    } else {
        Button("Approve", {
            c.ui.confirm = "Approve #${c.pr.number}?" to {
                c.act("approve", "review", reviewBody("approve", text), clear)
            }
        }, each, variant = ButtonVariant.Filled, enabled = c.ui.idle, fill = true)
    }
}

@Composable
private fun CommentForm(c: PullCtx, text: String, onText: (String) -> Unit, onDismiss: () -> Unit) {
    val send = { event: String ->
        onDismiss()
        c.act(event, "review", reviewBody(event, text)) { onText("") }
    }
    val ready = c.ui.idle && text.isNotBlank()
    Sheet(onDismiss, "Comment on #${c.pr.number}", padded = false) {
        TextField(
            text,
            onText,
            Modifier.padding(horizontal = Tokens.listPad),
            placeholder = "Comment",
            minLines = 3,
            maxLines = 8
        )
        ButtonRow(Modifier.padding(top = Tokens.sp8)) {
            val each = Modifier.weight(1f)
            if (!c.pr.mine) {
                Button("Request changes", { send("request_changes") }, each, enabled = ready, fill = true)
            }
            Button("Comment", { send("comment") }, each, ButtonVariant.Filled, enabled = ready, fill = true)
        }
    }
}

@Composable
private fun MergeSheet(c: PullCtx, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Merge #${c.pr.number}", padded = false, full = false) {
        MERGE_METHODS.forEach { (method, label) ->
            ListRow(label, onClick = {
                onDismiss()
                c.ui.confirm = "Merge #${c.pr.number} (${label.lowercase()})?" to {
                    c.act("merge", "merge", mergeBody(method))
                }
            })
        }
    }

@Composable
private fun PullBody(c: PullCtx, load: Loaded<PullRequestDetail>, reload: () -> Unit) {
    val number = c.pr.number
    val d = load.data
    var openFile by rememberSaveable(number) { mutableStateOf<String?>(null) }
    val all = rememberSaveable(number) { mutableStateOf(listOf<String>()) }
    val diffs = rememberDiffs(d?.diff)
    val files = d?.files.orEmpty()
    val few = shownRows(files.size, FILES in all.value)
    val patch = remember(files, few, diffs, openFile) { patchRows(files.take(few), diffs, openFile) }
    val patchScroll = rememberScrollState()
    LazyColumn(Modifier.fillMaxSize()) {
        if (c.ui.busy.isNotEmpty()) item { Hint("Running ${c.ui.busy.replace('_', ' ')}…") }
        if (d == null || load.error.isNotEmpty()) item { LoadState("the pull request", load, reload) }
        if (d == null) return@LazyColumn
        if (d.body.isNotBlank()) {
            item {
                Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp8)) { Markdown(d.body) }
            }
        }
        item {
            Column {
                Findings(c.hub, number.toString()) {
                    all.value += FILES
                    openFile = it.file
                }
            }
        }
        pullChecks(c, d, all)
        pullReviews(d, all)
        itemGroup(
            "Commits",
            d.commits,
            key = { it.oid },
            open = COMMITS in all.value,
            onOpen = { all.value += COMMITS },
            limit = 0,
            more = { "Show ${plural(it, "commit")}" },
            start = Tokens.listPad
        ) { ListRow(firstLine(it.message)) }
        if (files.isNotEmpty()) item { GroupHeading("Files changed") }
        lazyDiffFiles(patch, openFile, patchScroll) { openFile = it }
        if (few < files.size) {
            item { MoreRow("Show ${files.size - few} more", { all.value += FILES }, start = Tokens.listPad) }
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp8)) }
    }
}

private const val FILES = "files"
private const val COMMITS = "commits"
private const val CHECKS = "checks"
private const val REVIEWS = "reviews"
private val CHECK_ORDER = listOf("failure", "pending")

// The checks that failed first, then the ones that run. A name can come twice, so a row's key is its place.
private fun LazyListScope.pullChecks(pc: PullCtx, d: PullRequestDetail, all: MutableState<List<String>>) = itemGroup(
    "Checks",
    d.checks.sortedBy { c -> CHECK_ORDER.indexOf(c.state).let { if (it < 0) CHECK_ORDER.size else it } }
        .withIndex().toList(),
    key = { "check-${it.index}" },
    open = CHECKS in all.value,
    onOpen = { all.value += CHECKS },
    start = Tokens.listPad
) { (_, c) -> CheckRow(pc, c) }

@Composable
private fun CheckRow(pc: PullCtx, c: PrCheck) {
    val link = openLink()
    val line = when (c.state) {
        "success" -> "Passed"
        "failure" -> stateLine("Failed", av.err)
        "pending" -> stateLine("Running", av.agent)
        else -> null
    }
    val fix = RowSwipe("Fix with the agent", "wrench") { pc.fix(c) }
        .takeIf { c.state == "failure" && pc.ui.idle && !pc.hub.readOnly }
    if (c.url.isEmpty() && fix == null) {
        ListRow(c.name, line)
        return
    }
    val menu: @Composable ColumnScope.(() -> Unit) -> Unit = { close ->
        MenuItem("Fix with the agent", "wrench", {
            close()
            fix?.run?.invoke()
        })
    }
    ItemRow(
        c.name,
        { if (c.url.isEmpty()) fix?.run?.invoke() else link(c.url) },
        RowLead.None,
        line = line,
        start = fix,
        menu = menu.takeIf { fix != null }
    )
}

private fun LazyListScope.pullReviews(d: PullRequestDetail, all: MutableState<List<String>>) = itemGroup(
    "Reviews",
    d.reviews.withIndex().toList(),
    key = { "review-${it.index}" },
    open = REVIEWS in all.value,
    onOpen = { all.value += REVIEWS },
    start = Tokens.listPad
) { (_, r) ->
    val ago = agoShort(isoMillis(r.at), System.currentTimeMillis(), " ago")
    Column {
        ListRow(r.author, reviewLabel(r.state)?.let { (l, t) -> stateLine(l, t.color(), ago) } ?: ago)
        if (r.body.isNotBlank()) {
            Column(Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp6)) {
                Markdown(r.body)
            }
        }
    }
}
