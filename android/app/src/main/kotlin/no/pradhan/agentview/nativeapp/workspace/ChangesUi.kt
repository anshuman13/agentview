package no.pradhan.agentview.nativeapp.workspace

import android.content.SharedPreferences
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.style.TextDecoration
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.ConfirmDialog
import io.github.anshuman13.tilework.Dialog
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuSeparator
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TextField
import io.github.anshuman13.tilework.TextRole
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.branchDiff
import no.pradhan.agentview.nativeapp.app.hub.branches
import no.pradhan.agentview.nativeapp.app.hub.changesStatus
import no.pradhan.agentview.nativeapp.app.hub.commit
import no.pradhan.agentview.nativeapp.app.hub.commitDiff
import no.pradhan.agentview.nativeapp.app.hub.git
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.hub.undoChange
import no.pradhan.agentview.nativeapp.app.hub.undoFiles
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.codex.autopilot.GitCommit
import no.pradhan.agentview.nativeapp.sessions.metaLine
import no.pradhan.agentview.nativeapp.ui.GROUP_ROWS
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.shownRows

private const val REFRESH_DEBOUNCE_MS = 300L
private const val REFRESH_POLL_MS = 30_000L

// With only one group of files, that group shows more of them.
private const val ONLY_GROUP_ROWS = 8

// What the page keeps on this phone: the branch it compares with, how it shows a diff, and the files marked as viewed.
private class DiffChoice(private val prefs: SharedPreferences, private val cwd: String) {
    private val baseState = mutableStateOf(prefs.getString(compareBaseKey(cwd), null))
    private val hideWsState = mutableStateOf(prefs.getBoolean(HIDE_WS_KEY, false))
    private val scopeState = mutableStateOf(prefs.getString(SCOPE_KEY, null))
    private val seen = mutableStateOf(decodeViewed(prefs.getString(viewedKey(cwd), null)))

    val base get() = baseState.value
    val hideWs get() = hideWsState.value
    val scope get() = scopeState.value

    // The section stays with nothing in it while a choice made there may be why.
    val isSet get() = base != null || scope != null

    fun compareWith(branch: String?) {
        prefs.edit().putString(compareBaseKey(cwd), branch).apply()
        baseState.value = branch
    }

    fun toggleWs() {
        hideWsState.value = !hideWs
        prefs.edit().putBoolean(HIDE_WS_KEY, hideWs).apply()
    }

    fun toggleUncommitted() {
        scopeState.value = if (scope == UNCOMMITTED) null else UNCOMMITTED
        prefs.edit().putString(SCOPE_KEY, scope).apply()
    }

    fun viewed(hashes: Map<String, String>) = viewedAfter(seen.value, hashes)

    fun toggleViewed(f: GitFile, hashes: Map<String, String>) {
        seen.value = viewedAfter(seen.value, hashes, rowKey(f))
        prefs.edit().putString(viewedKey(cwd), encodeViewed(seen.value)).apply()
    }
}

// Where the page is: the file it shows, or the pager's first file and its files.
private class ChangesPlace(
    val file: MutableState<String?>,
    val line: MutableState<Int?>,
    val pager: MutableState<List<String>?>,
    val kept: MutableState<List<String>>,
    // Why the last commit was refused, while its dialog is open.
    val marked: MutableState<ConflictMarks?>
) {
    fun review(files: List<GitFile>, f: GitFile) {
        val paths = files.map { it.path }.distinct()
        pager.value = listOf(paths.indexOf(f.path).toString()) + paths
    }

    fun show(path: String, at: Int) {
        line.value = at
        file.value = path
    }
}

@Composable
private fun rememberPlace(chat: String?) = ChangesPlace(
    rememberSaveable(chat) { mutableStateOf<String?>(null) },
    rememberSaveable(chat) { mutableStateOf<Int?>(null) },
    rememberSaveable(chat) { mutableStateOf<List<String>?>(null) },
    rememberSaveable(chat) { mutableStateOf(listOf<String>()) },
    remember(chat) { mutableStateOf<ConflictMarks?>(null) }
)

private class GitOps(
    val hub: Hub,
    val cwd: String,
    status: GitStatus?,
    private val choice: DiffChoice,
    private val place: ChangesPlace,
    private val reload: () -> Unit,
    val onUndoAll: () -> Unit
) {
    val files = status?.files.orEmpty()
    val staged = files.filter { it.staged }
    val changes = files.filter { !it.staged }

    // Git goes back on nothing in a file with a conflict.
    val canUndo = changes.filter { !it.conflict }
    val alsoCommits = status?.let { alsoCommits(it.outside.staged, it.operation != null) }
    private val hashes = status?.hashes.orEmpty()
    private val viewed = choice.viewed(hashes)

    fun isViewed(f: GitFile) = rowKey(f) in viewed

    fun canView(f: GitFile) = hashes[rowKey(f)] != null

    fun toggleViewed(f: GitFile) = choice.toggleViewed(f, hashes)

    fun open(f: GitFile) = place.review(files, f)

    fun stage(list: List<GitFile>) = run("stage", pathsBody(list))

    fun unstage(list: List<GitFile>) = run("unstage", pathsBody(list))

    fun undo(list: List<GitFile>) = hub.undoFiles("discard", list) { reload() }

    fun commit(message: MutableState<String>, force: Boolean = false) = hub.commit(message.value, force, {
        place.marked.value = it
    }) {
        if (it) message.value = ""
        reload()
    }

    fun run(action: String, body: String, done: () -> Unit = {}) = hub.git(action, body, "Could not $action") {
        if (it) done()
        reload()
    }
}

// Source control: the message and Commit, staged and changed files, and the branch's commits. A file opens as its diff.
@Composable
fun ChangesScreen(hub: Hub, onBack: () -> Unit) {
    val chat by hub.store.state.select { it.shownId }
    val cwd by hub.store.state.select { s -> s.session?.cwd ?: s.live.firstOrNull { it.id == s.shownId }?.cwd ?: "" }
    val choice = remember(cwd) { DiffChoice(hub.prefs, cwd) }
    val place = rememberPlace(chat)
    val message = rememberSaveable(chat) { mutableStateOf("") }
    val (load, reload) = rememberLoad(chat) { hub.changesStatus() }
    val file = place.file.value
    TellPage {
        pageText("Source control", file?.substringAfterLast('/')) {
            fact("Folder", cwd)
            fact("Open file", file)
            fact("Line", place.line.value)
            // The place of the first one, then the paths.
            place.pager.value?.let { p -> fact("Open change", p.drop(1).getOrNull(p[0].toInt())) }
            list("Changed files", load.data?.files.orEmpty().map { it.path }.distinct())
        }
    }
    if (file != null) {
        FileScreen(hub, file, onBack = {
            place.file.value = null
            place.line.value = null
        }, line = place.line.value)
    } else if (place.pager.value != null) {
        OpenedChanges(hub, place, reload)
    } else {
        KeepFresh(hub, chat, reload)
        ChangesPage(hub, choice, place, load, reload, message, onBack)
    }
}

// A file the agent or watcher reports changed refreshes after the burst; the slow poll catches git commands run
// outside.
@Composable
private fun KeepFresh(hub: Hub, chat: String?, onChange: () -> Unit) {
    val reload by rememberUpdatedState(onChange)
    LaunchedEffect(hub, chat) {
        hub.fileChanged.collectLatest {
            delay(REFRESH_DEBOUNCE_MS)
            reload()
        }
    }
    WhileStarted(chat) {
        while (true) {
            delay(REFRESH_POLL_MS)
            reload()
        }
    }
}

@Composable
private fun OpenedChanges(hub: Hub, place: ChangesPlace, reload: () -> Unit) {
    val open = place.pager.value ?: return
    val first = open[0].toInt()
    ChangesPager(
        hub,
        open.drop(1),
        first,
        place.kept.value.toSet(),
        onKeep = { place.kept.value += it },
        onRevert = { p ->
            val rest = open.drop(1) - p
            place.kept.value -= p
            reload()
            place.pager.value =
                if (rest.isEmpty()) null else listOf(minOf(first, rest.size - 1).toString()) + rest
        },
        onBack = {
            place.pager.value = null
            reload()
        }
    )
}

@Composable
private fun ChangesPage(
    hub: Hub,
    choice: DiffChoice,
    place: ChangesPlace,
    load: Loaded<GitStatus>,
    reload: () -> Unit,
    message: MutableState<String>,
    onBack: () -> Unit
) {
    val chat by hub.store.state.select { it.shownId }
    val cwd by hub.store.state.select { st -> shownCwd(st).orEmpty() }
    val status = load.data
    val changed = status?.files.orEmpty()
    val (lines, _) = rememberLoad(chat, changed, status?.hashes) {
        hub.uncommittedOf(changed)
    }
    val (branch, reloadBranch) = rememberLoad(chat, choice.base, choice.hideWs, choice.scope) {
        hub.branchDiff(choice.base, choice.hideWs, choice.scope)
    }
    val since = rememberCommitted(hub, branch, status?.branch, choice)
    var asksAll by remember { mutableStateOf(false) }
    val ops = GitOps(hub, cwd, status, choice, place, reload) { asksAll = true }
    val counts = lines.data?.files.orEmpty().associateBy { it.path }
    val groups = rememberSaveable(chat) { mutableStateOf(listOf<String>()) }

    Column(Modifier.fillMaxSize()) {
        PageHeader("Source control", onBack = onBack) {
            MoreButton { close ->
                ChangesMenu(ops, close) {
                    reload()
                    reloadBranch()
                }
            }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { LoadState("the changes", load, reload) }
                if (status != null) {
                    workingFiles(placeLine(cwd, status), message, ops, counts, groups)
                    item { NoChanges(ops.files.isEmpty() && since == null) }
                    if (since != null) committedSection(since)
                    item { BranchProblem(branch, reloadBranch) }
                    item { Column { Findings(hub, "local") { place.show(it.file, it.line) } } }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
    if (asksAll) UndoAllDialog(ops) { asksAll = false }
    place.marked.value?.let { m ->
        MarkedDialog(m, { place.show(m.file, m.line) }, { ops.commit(message, force = true) }) {
            place.marked.value = null
        }
    }
}

// The commit was refused for a mark of a conflict: go to it, or commit a text that only looks like one.
@Composable
private fun MarkedDialog(m: ConflictMarks, onOpen: () -> Unit, onCommit: () -> Unit, onDismiss: () -> Unit) = Dialog(
    "Not committed",
    onDismiss,
    detail = "${m.text}. Commit anyway only when the text just looks like such marks, as in a manual.",
    actions = {
        if (!m.opens) Button("Cancel", onDismiss)
        Button("Commit anyway", {
            onDismiss()
            onCommit()
        })
        if (m.opens) {
            Button("Go to line ${m.line}", {
                onDismiss()
                onOpen()
            }, variant = ButtonVariant.Filled)
        }
    }
)

// The lines each changed file gained and lost; not asked for while nothing is changed.
private suspend fun Hub.uncommittedOf(files: List<GitFile>) =
    if (files.isEmpty()) null else branchDiff(null, false, UNCOMMITTED)

@Composable
private fun NoChanges(shown: Boolean) {
    if (shown) EmptyState("No changes", small = false)
}

@Composable
private fun BranchProblem(load: Loaded<BranchDiff>, onRetry: () -> Unit) {
    if (load.data == null && load.error.isNotEmpty()) {
        MoreRow("Could not load the commits, try again", onRetry, start = Tokens.listPad)
    }
}

@Composable
private fun UndoAllDialog(ops: GitOps, onDismiss: () -> Unit) {
    val (title, detail) = undoAllAsk(ops.canUndo.size, ops.canUndo.any { it.status == "?" })
    ConfirmDialog(
        title,
        detail,
        "Undo all",
        { ops.undo(ops.canUndo) },
        danger = false,
        onDismiss = onDismiss
    )
}

private fun LazyListScope.workingFiles(
    place: String,
    message: MutableState<String>,
    ops: GitOps,
    counts: Map<String, PrFile>,
    groups: MutableState<List<String>>
) {
    item { HintLine(place) }
    if (ops.files.isNotEmpty()) {
        item { CommitBox(message, ops) }
        item { AlsoCommits(ops.alsoCommits) }
    }
    fileGroup("Staged", ops.staged, ops, counts, groups)
    fileGroup("Changes", ops.changes, ops, counts, groups)
}

private fun placeLine(cwd: String, s: GitStatus) = metaLine(
    cwd.substringAfterLast('/'),
    s.branch.ifEmpty { "No branch" },
    if (s.behind > 0) "${s.behind} behind" else null,
    if (s.ahead > 0) "${s.ahead} ahead" else null
)

@Composable
private fun ChangesMenu(ops: GitOps, close: () -> Unit, refresh: () -> Unit) {
    val item = @Composable { text: String, icon: String, danger: Boolean, run: () -> Unit ->
        MenuItem(text, icon, {
            close()
            run()
        }, danger = danger)
    }
    if (ops.changes.isNotEmpty()) item("Stage all changes", "add", false) { ops.stage(ops.changes) }
    if (ops.staged.isNotEmpty()) item("Write the message", "sparkle", false) { ops.hub.askChat(DRAFT_PROMPT) }
    if (ops.files.isNotEmpty()) item("Review the changes", "sparkle", false) { ops.hub.askChat(REVIEW_LOCAL) }
    item("Refresh", "refresh", false, refresh)
    if (ops.staged.isNotEmpty()) item("Unstage all changes", "remove", false) { ops.unstage(ops.staged) }
    if (ops.canUndo.isNotEmpty()) {
        MenuSeparator()
        item("Undo all changes", "discard", false, ops.onUndoAll)
    }
}

@Composable
private fun CommitBox(message: MutableState<String>, ops: GitOps) {
    val written = message.value.isNotBlank()
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.Bottom
    ) {
        TextField(
            message.value,
            { message.value = it },
            Modifier.weight(1f),
            placeholder = "Message",
            minLines = 1,
            maxLines = 6
        )
        Button(
            "Commit",
            { ops.commit(message) },
            variant = if (written) ButtonVariant.Filled else ButtonVariant.Outlined,
            enabled = ops.staged.isNotEmpty() && written
        )
    }
}

@Composable
private fun AlsoCommits(line: String?) {
    if (line != null) {
        Text(line, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4), role = TextRole.Caption)
    }
}

private fun LazyListScope.fileGroup(
    title: String,
    files: List<GitFile>,
    ops: GitOps,
    counts: Map<String, PrFile>,
    groups: MutableState<List<String>>
) = itemGroup(
    title,
    files,
    key = { rowKey(it) },
    open = title in groups.value,
    onOpen = { groups.value += title },
    limit = if (files.size == ops.files.size) ONLY_GROUP_ROWS else GROUP_ROWS,
    start = Tokens.listPad
) { ChangeRow(it, ops, counts[it.path]) }

@Composable
private fun ChangeRow(f: GitFile, ops: GitOps, lines: PrFile?) {
    val viewed = ops.isViewed(f)
    val move = if (f.staged) {
        SwipeAction("Unstage", "remove") { ops.unstage(listOf(f)) }
    } else {
        SwipeAction("Stage", "add") { ops.stage(listOf(f)) }
    }
    val mark = SwipeAction(if (viewed) "Mark as not viewed" else "Mark as viewed", "check") { ops.toggleViewed(f) }
        .takeIf { ops.canView(f) }
    ItemRow(
        AnnotatedString(
            f.path.substringAfterLast('/'),
            SpanStyle(
                color = if (viewed) palette.fgMuted else palette.fg,
                textDecoration = if (f.status == "D") TextDecoration.LineThrough else null
            )
        ),
        { ops.open(f) },
        RowLead.None,
        line = metaLine(stateWord(f), if (viewed) "Viewed" else null, parentOf(f.path)),
        time = lines?.let { lineCounts(it.additions, it.deletions) },
        start = move,
        end = mark
    ) { close -> ChangeMenu(f, ops, listOfNotNull(move, mark), close) }
}

@Composable
private fun ChangeMenu(f: GitFile, ops: GitOps, swipes: List<SwipeAction>, close: () -> Unit) {
    swipes.forEach { s ->
        MenuItem(s.label, s.icon.orEmpty(), {
            close()
            s.onSwipe()
        })
    }
    MenuItem("Attach as context", "mention", {
        close()
        ops.hub.draftPrompt(mentionOf(f.path, ops.cwd) + " ")
    })
    CopyPathItems(f.path, ops.cwd, name = false, close)
    if (!f.staged && !f.conflict) {
        MenuSeparator()
        MenuItem("Undo changes", "discard", {
            close()
            ops.undo(listOf(f))
        })
    }
}

// Which commit is picked, and which rows of the section are open.
private class CommittedOpen(
    val picked: MutableState<String?>,
    val patches: MutableState<List<String>>,
    val more: MutableState<List<String>>
)

// The picked commit's files as they load, and the shown diff split by file.
private class CommittedLoad(val state: Loaded<BranchDiff?>, val diffs: Map<String, String>?, val onRetry: () -> Unit)

// The section of the branch's commits: what it compares, and the files of the picked commit or of all.
private class Committed(
    val branch: BranchDiff,
    val current: String?,
    val choice: DiffChoice,
    val rows: CommittedOpen,
    val load: CommittedLoad,
    val onBases: () -> Unit
) {
    private val picked = rows.picked
    val patches = rows.patches
    val open = rows.more
    val pick = picked.value?.takeIf { h -> branch.commits.any { it.hash == h } }

    // The files of the picked commit, or of the whole branch.
    val shown = if (pick == null) branch else load.state.data
    val allOpen = shown?.files.orEmpty().let { f -> f.isNotEmpty() && f.all { it.path in patches.value } }

    fun pickCommit(hash: String?) {
        picked.value = hash
        patches.value = emptyList()
        open.value -= FILES
    }

    fun toggleAll() {
        patches.value = if (allOpen) emptyList() else shown?.files.orEmpty().map { it.path }
        open.value = if (allOpen) open.value - FILES else open.value + FILES
    }

    companion object {
        const val FILES = "files"
        const val COMMITS = "commits"
    }
}

@Composable
private fun rememberCommitted(
    hub: Hub,
    load: Loaded<BranchDiff>,
    current: String?,
    choice: DiffChoice
): Committed? {
    val chat by hub.store.state.select { it.shownId }
    val picked = rememberSaveable(chat) { mutableStateOf<String?>(null) }
    val rows = CommittedOpen(
        picked,
        rememberSaveable(chat) { mutableStateOf(listOf<String>()) },
        rememberSaveable(chat) { mutableStateOf(listOf<String>()) }
    )
    val (commit, retry) = rememberLoad(chat, picked.value, choice.hideWs) {
        picked.value?.let { hub.commitDiff(it, choice.hideWs) }
    }
    var bases by remember { mutableStateOf<BranchList?>(null) }
    val scope = rememberCoroutineScope()
    val branch = load.data
    bases?.let { list ->
        BaseSheet(list, branch?.base, { bases = null }) { choice.compareWith(it.takeIf { b -> b != list.base }) }
    }
    val diffs = rememberDiffs(if (picked.value == null) branch?.diff else commit.data?.diff)
    if (branch == null || (branch.files.isEmpty() && !choice.isSet)) return null
    return Committed(branch, current, choice, rows, CommittedLoad(commit, diffs, retry)) {
        scope.launch { bases = runCatching { hub.branches() }.getOrElse { BranchList() } }
    }
}

@Composable
private fun BaseSheet(list: BranchList, current: String?, onDismiss: () -> Unit, onPick: (String) -> Unit) =
    Sheet(onDismiss, "Compare against", padded = false, full = false) {
        if (list.branches.isEmpty()) HintLine("No other branches")
        list.branches.forEach { b ->
            ChoiceRow(b, if (b == list.base) "Default" else null, checked = b == current, onClick = {
                onDismiss()
                onPick(b)
            })
        }
    }

private fun LazyListScope.committedSection(s: Committed) {
    val b = s.branch
    item {
        Row(Modifier.padding(end = Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
            SectionHeader(committedLabel(s.current, b.base, b.scope), Modifier.weight(1f))
            // The heading has more room above its text than below; the dots move down with the text.
            Box(Modifier.offset(y = (Tokens.sp10 - Tokens.sp2) / 2)) { MoreButton { close -> CommittedMenu(s, close) } }
        }
    }
    if (b.commits.size > 1) commitRows(s)
    val files = s.shown?.files
    if (files == null) {
        item {
            if (s.load.state.error.isEmpty()) {
                Loading("Loading the commit…")
            } else {
                MoreRow("Could not load the commit, try again", s.load.onRetry, start = Tokens.listPad)
            }
        }
        return
    }
    if (files.isEmpty()) item { HintLine("No changes") }
    if (files.isNotEmpty() && b.commits.size > 1) item { SectionHeader("Files changed") }
    val few = shownRows(files.size, Committed.FILES in s.open.value)
    items(files.take(few), key = { "since:${it.path}" }) { CommittedFile(it, s) }
    if (few < files.size) {
        item { MoreRow("Show ${files.size - few} more", { s.open.value += Committed.FILES }, start = Tokens.listPad) }
    }
}

private fun LazyListScope.commitRows(s: Committed) {
    val commits = s.branch.commits
    val few = shownRows(commits.size, Committed.COMMITS in s.open.value)
    val now = System.currentTimeMillis()
    items(commits.take(few), key = { it.hash }) { c -> CommitLine(c, now, s) }
    if (few < commits.size) {
        item {
            MoreRow("Show ${commits.size - few} more commits", {
                s.open.value += Committed.COMMITS
            }, start = Tokens.listPad)
        }
    }
    if (s.pick != null) {
        item { MoreRow("Show the files of all commits", { s.pickCommit(null) }, start = Tokens.listPad) }
    }
}

@Composable
private fun CommitLine(c: GitCommit, now: Long, s: Committed) = ItemRow(
    c.subject,
    { s.pickCommit(c.hash.takeIf { it != s.pick }) },
    RowLead.None,
    time = agoShort(c.at, now),
    selected = s.pick == c.hash
)

@Composable
private fun CommittedFile(f: PrFile, s: Committed) = Column {
    DiffFileRow(f) { s.patches.value = toggledOpen(s.patches.value, f.path) }
    if (f.path in s.patches.value && s.load.diffs != null) {
        val none = if (s.shown?.diff.isNullOrEmpty()) "Diff too large to show" else "No diff"
        PatchView(s.load.diffs[f.path] ?: none, f.path)
    }
}

@Composable
private fun ColumnScope.CommittedMenu(s: Committed, close: () -> Unit) {
    if (s.current != s.branch.base && s.branch.scope != UNCOMMITTED) {
        MenuItem("Compare against…", "git-branch", {
            close()
            s.onBases()
        })
    }
    MenuItem(if (s.allOpen) "Collapse all files" else "Expand all files", "", {
        close()
        s.toggleAll()
    })
    MenuItem("Uncommitted changes", "", {
        close()
        s.choice.toggleUncommitted()
    }, checked = s.choice.scope == UNCOMMITTED)
    MenuItem("Hide whitespace changes", "", {
        close()
        s.choice.toggleWs()
    }, checked = s.choice.hideWs)
}

// A line of a file that was held, and what puts its block back, or null where nothing can.
private class LineComment(val path: String, val row: DiffRow, val revert: (() -> Unit)?)

// The changed files, one per page to swipe between, each a line diff with Keep and Undo below.
@Composable
fun ChangesPager(
    hub: Hub,
    paths: List<String>,
    start: Int,
    reviewed: Set<String>,
    onKeep: (String) -> Unit,
    onRevert: (String) -> Unit,
    onBack: () -> Unit
) {
    BackHandler(onBack = onBack)
    val pager = rememberPagerState(initialPage = start.coerceIn(0, maxOf(0, paths.size - 1))) { paths.size }
    var comment by remember { mutableStateOf<LineComment?>(null) }
    if (paths.isEmpty()) {
        LaunchedEffect(Unit) { onBack() }
        return
    }
    val at = pager.currentPage.coerceIn(0, paths.lastIndex)
    val path = paths[at]
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize()) {
        PageHeader(path.substringAfterLast('/'), onBack = onBack, trailing = "${at + 1} of ${paths.size}")
        HorizontalPager(pager, Modifier.weight(1f), key = { paths.getOrElse(it) { "" } }) { page ->
            ReviewPage(hub, paths[page]) { comment = it }
        }
        PagerButtons(path in reviewed, !hub.readOnly, {
            onKeep(path)
            if (at < paths.lastIndex) scope.launch { pager.animateScrollToPage(at + 1) }
        }) { hub.undoFiles("revert", listOf(GitFile(path))) { if (it) onRevert(path) } }
    }
    comment?.let { c ->
        CommentSheet(
            "Comment on ${c.path.substringAfterLast('/')}:${c.row.no}",
            c.row.line.text,
            onSend = { text -> hub.draftPrompt(commentPrompt(c.path, c.row, text)) },
            onRevert = c.revert?.takeIf { !hub.readOnly },
            onDismiss = { comment = null }
        )
    }
}

@Composable
private fun PagerButtons(kept: Boolean, canUndo: Boolean, onKeep: () -> Unit, onUndo: () -> Unit) = ButtonRow(
    Modifier.padding(vertical = Tokens.sp4)
) {
    Button(if (kept) "Kept" else "Keep", onKeep, Modifier.weight(1f), fill = true)
    if (canUndo) {
        Button("Undo", onUndo, Modifier.weight(1f), variant = ButtonVariant.Plain, fill = true)
    }
}

@Composable
private fun ReviewPage(hub: Hub, path: String, onComment: (LineComment) -> Unit) {
    val (load, reload) = rememberLoad(path, hub.pageChat) { hub.readFile(path) }
    val file = load.data
    when {
        file == null -> LoadState("the file", load, reload)
        file.error != null -> ErrorState(fileError(file.error), small = false, raw = file.error, onRetry = reload)
        file.image -> EmptyState("Image file", small = false)
        file.binary -> EmptyState("Binary file", small = false)
        else -> {
            val lines = remember(file) { fileDiffLines(file.original, file.content) }
            val rows = remember(lines) { diffRows(lines, true) }
            NumberedDiffView(rows, langOf(path), true) { row ->
                val k = blockOf(lines, row.line)
                val revert = { hub.undoChange(path, revertBlock(lines, k), file.mtime) { reload() } }
                onComment(LineComment(path, row, revert.takeIf { k >= 0 && file.original.isNotEmpty() }))
            }
        }
    }
}

// A comment on one line. What the line can do besides stands beside the send button.
@Composable
fun CommentSheet(
    title: String,
    quote: String,
    onSend: (String) -> Unit,
    onDismiss: () -> Unit,
    initial: String = "",
    sendLabel: String = "Send to composer",
    onRevert: (() -> Unit)? = null,
    onRemove: (() -> Unit)? = null
) {
    var text by rememberSaveable { mutableStateOf(initial) }
    Sheet(onDismiss, title, padded = false) {
        Column(
            Modifier.padding(horizontal = Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            Text(quote, style = Mono, color = palette.fgMuted)
            TextField(text, { text = it }, placeholder = "Comment", minLines = 2, maxLines = 6)
        }
        ButtonRow(Modifier.padding(top = Tokens.sp8)) {
            if (onRemove != null) {
                Button("Remove", {
                    onRemove()
                    onDismiss()
                }, Modifier.weight(1f), fill = true)
            }
            if (onRevert != null) {
                Button("Undo", {
                    onRevert()
                    onDismiss()
                }, Modifier.weight(1f), fill = true)
            }
            Button(sendLabel, {
                onSend(text)
                onDismiss()
            }, Modifier.weight(1f), variant = ButtonVariant.Filled, enabled = text.isNotBlank(), fill = true)
        }
    }
}
