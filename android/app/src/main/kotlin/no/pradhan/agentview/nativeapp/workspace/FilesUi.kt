package no.pradhan.agentview.nativeapp.workspace

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberCopyText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.readDir
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.hub.searchFiles
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.composer.unsentWait
import no.pradhan.agentview.nativeapp.chat.transcript.ChatImage
import no.pradhan.agentview.nativeapp.chat.work.unsentOn
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.shownRows
import kotlin.coroutines.cancellation.CancellationException

private const val SEARCH_DEBOUNCE_MS = 250L
private const val MAX_INDENT_DEPTH = 6

// Files: the repo tree of the chat's folder and a file view.
@Composable
fun FilesScreen(hub: Hub, onBack: () -> Unit) {
    val shownId by hub.store.state.select { it.shownId }
    val chat = shownId
    var open by rememberSaveable(chat) { mutableStateOf<String?>(null) }
    var openLine by rememberSaveable(chat) { mutableStateOf<Int?>(null) }
    var query by rememberSaveable(chat) { mutableStateOf("") }
    var found by remember(chat) { mutableStateOf<Pair<String, Result<FileHits>>?>(null) }
    val dirs = remember(chat) { mutableStateMapOf<String, List<DirEntry>>() }
    var expanded by rememberSaveable(chat) { mutableStateOf(listOf<String>()) }
    var showHidden by rememberSaveable { mutableStateOf(false) }
    var error by remember(chat) { mutableStateOf("") }
    val (rows, missing) = treeRows(dirs, expanded.toSet(), showHidden)
    val loading = remember(chat) { mutableStateMapOf<String, Boolean>() }
    var refresh by remember { mutableStateOf(0) }
    var again by remember { mutableStateOf(0) }
    val cwd by hub.store.state.select { st -> shownCwd(st).orEmpty() }

    suspend fun fetch(paths: List<String>) = coroutineScope {
        for (p in paths.filter { loading[it] != true }) launch {
            loading[p] = true
            try {
                runCatching { hub.readDir(p) }
                    .onSuccess {
                        dirs[p] = it
                        error = ""
                    }
                    .onFailure {
                        if (it !is CancellationException && p.isEmpty()) {
                            error = it.message ?: "Could not list the files"
                        }
                    }
            } finally { loading[p] = false }
        }
    }
    LaunchedEffect(missing.joinToString("\n"), chat) { fetch(missing) }
    LaunchedEffect(refresh) { if (refresh > 0) fetch(dirs.keys.ifEmpty { setOf("") }.toList()) }

    val q = fileQuery(query)
    LaunchedEffect(q, chat, again) {
        if (q == null) return@LaunchedEffect
        found = null
        delay(SEARCH_DEBOUNCE_MS)
        val r = runCatching { hub.searchFiles(q) }
        if (r.exceptionOrNull() !is CancellationException) found = q to r
    }

    val o = open
    TellPage {
        pageText("Files", o?.substringAfterLast('/')) {
            fact("Folder", cwd)
            fact("Open file", o)
            fact("Line", openLine)
            fact("Search", query)
            if (o == null) list("Open folders", expanded)
        }
    }
    if (o != null) {
        FileScreen(hub, o, onBack = {
            open = null
            openLine = null
        }, line = openLine)
        return
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Files", onBack = onBack) {
            MoreButton { close ->
                MenuItem(if (showHidden) "Hide ignored files" else "Show ignored files", "eye", {
                    close()
                    showHidden = !showHidden
                })
                MenuItem("Collapse folders", "collapse-all", {
                    close()
                    expanded = emptyList()
                })
                MenuItem("Refresh", "refresh", {
                    close()
                    refresh++
                })
            }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { SearchField(query, { query = it }, searchHint(cwd), Modifier.padding(top = Tokens.sp4)) }
                if (q != null) {
                    foundRows(found?.takeIf { it.first == q }?.second, { again++ }) { h ->
                        openLine = h.line
                        open = h.path
                    }
                } else {
                    if (dirs[""] == null) {
                        item { LoadState("the files", Loaded<Unit>(error = error), { refresh++ }) }
                    } else if (rows.isEmpty()) {
                        item { EmptyState("No files", small = false) }
                    }
                    items(rows, key = { it.path }) { r ->
                        TreeLine(r, r.path in expanded, cwd) {
                            when {
                                !r.dir -> open = r.path
                                r.path in expanded -> expanded -= r.path
                                else -> expanded += r.path
                            }
                        }
                    }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
}

private fun searchHint(cwd: String) =
    cwd.substringAfterLast('/').let { if (it.isEmpty()) "Search in files" else "Search in $it" }

private fun LazyListScope.foundRows(found: Result<FileHits>?, onRetry: () -> Unit, onOpen: (SearchHit) -> Unit) {
    val hits = found?.getOrNull()
    when {
        found == null -> item { HintLine("Searching…") }
        hits == null -> item {
            ErrorState(
                "Could not search the files",
                small = false,
                raw = found.exceptionOrNull()?.message,
                onRetry = onRetry
            )
        }
        hits.hits.isEmpty() -> item { HintLine("No results") }
        else -> items(hits.hits, key = { hitPlace(it) }) { h ->
            ItemRow(h.text.trim(), { onOpen(h) }, RowLead.None, line = hitPlace(h))
        }
    }
    if (hits?.more == true) item { HintLine("First 200 results") }
}

// A file or folder of the tree. A long press copies its path or name.
@Composable
private fun TreeLine(r: TreeRow, open: Boolean, cwd: String, onClick: () -> Unit) {
    var copying by remember { mutableStateOf(false) }
    Box {
        ListRow(
            r.name,
            modifier = Modifier.padding(start = Tokens.sp6 * minOf(r.depth, MAX_INDENT_DEPTH)),
            muted = r.hidden,
            leading = {
                TileworkIcon(
                    if (!r.dir) "file" else if (open) "folder-opened" else "folder",
                    null,
                    Tokens.iconMd,
                    tint = palette.fgMuted
                )
            },
            onClick = onClick,
            onLongClick = { copying = true },
        )
        Menu(copying, { copying = false }) { CopyPathItems(r.path, cwd) { copying = false } }
    }
}

// The Copy path, Copy relative path and Copy name items of a menu.
@Composable
fun CopyPathItems(path: String, cwd: String, name: Boolean = true, close: () -> Unit) {
    val copyText = rememberCopyText()
    val copies = pathCopies(path, cwd)
    fun copy(text: String, what: String) {
        close()
        copyText(text, what)
    }
    MenuItem("Copy path", "copy", { copy(copies.absolute, "Path") })
    copies.relative?.let { MenuItem("Copy relative path", "copy", { copy(it, "Relative path") }) }
    if (name) MenuItem("Copy name", "copy", { copy(copies.name, "Name") })
}

@Composable
fun FileScreen(
    hub: Hub,
    path: String,
    onBack: () -> Unit,
    diffFirst: Boolean = true,
    line: Int? = null,
    chat: String = hub.pageChat
) {
    BackHandler(onBack = onBack)
    val (load, reload) = rememberLoad(path, chat) { hub.readFile(path, chat) }
    val file = load.data
    LaunchedEffect(hub, path) { hub.fileChanged.collect { if (it == path) reload() } }
    var mode by rememberSaveable(path, line) { mutableStateOf(if (diffFirst && line == null) "diff" else "file") }
    var preview by rememberSaveable(path, line) { mutableStateOf(line == null) }
    var wrap by rememberSaveable { mutableStateOf(codeWrap) }
    var changes by rememberSaveable { mutableStateOf(true) }
    val canDiff = file != null && file.original.isNotEmpty() && file.original != file.content
    val isDoc = isMarkdown(path)
    val showDoc = preview && isDoc
    val diff = canDiff && mode == "diff" && !showDoc
    val docEdit = remember(path) { DocEditState() }

    Column(Modifier.fillMaxSize()) {
        PageHeader(path.substringAfterLast('/'), onBack = onBack) {
            MoreButton { close ->
                if (isDoc) {
                    MenuItem(
                        "Rendered document",
                        "open-preview",
                        {
                            close()
                            preview = !showDoc
                        },
                        checked = showDoc
                    )
                }
                if (canDiff) {
                    MenuItem(
                        "Change against the last commit",
                        "diff",
                        {
                            close()
                            preview = false
                            mode = if (diff) "file" else "diff"
                        },
                        checked = diff
                    )
                }
                if (diff) {
                    MenuItem("Changes only", "fold", {
                        close()
                        changes = !changes
                    }, checked = changes)
                }
                if (!showDoc) {
                    MenuItem("Word wrap", "word-wrap", {
                        close()
                        wrap = !wrap
                    }, checked = wrap)
                }
                MenuItem("Reload", "refresh", {
                    close()
                    reload()
                })
            }
        }
        Box(Modifier.fillMaxSize()) {
            when {
                file == null -> LoadState("the file", load, reload)
                file.error != null -> ErrorState(
                    fileError(file.error),
                    small = false,
                    raw = file.error,
                    onRetry = reload
                )
                file.image -> Column(Modifier.padding(Tokens.sp8)) { ChatImage(hub, chat, path) }
                file.binary -> EmptyState("Binary file", small = false)
                showDoc -> {
                    val tasks = remember(
                        path,
                        file.content
                    ) { if (isSpecPath(path)) specTasks(file.content) else emptyList() }
                    val blocks = remember(file.content) { docBlocks(file.content) }
                    LazyColumn(Modifier.fillMaxSize()) {
                        if (tasks.isNotEmpty()) item { SpecTasks(hub, path, tasks) }
                        item { Spacer(Modifier.padding(top = Tokens.sp4)) }
                        docBlockItems(hub, path, file.content, blocks, docEdit, reload)
                        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
                    }
                    DocAskSheet(hub, path, docEdit)
                }
                diff -> DiffLinesView(
                    remember(
                        file,
                        changes
                    ) { fileDiff(file.original, file.content).let { if (changes) changesOnly(it) else it } },
                    langOf(path),
                    wrap
                )
                else -> CodeView(
                    file.content,
                    langOf(path),
                    wrap,
                    line,
                    onQuote = { a, b, t -> hub.draftPrompt(linesQuote(path, a, b, t)) }
                )
            }
        }
    }
}

// The open tasks of a spec's list: a tap shows one whole, to start it. Its done ones are in the document below.
@Composable
private fun SpecTasks(hub: Hub, path: String, tasks: List<SpecTask>) {
    var all by rememberSaveable(path) { mutableStateOf(false) }
    var shown by remember(path) { mutableStateOf<SpecTask?>(null) }
    val left = tasks.filter { !it.done }
    val few = shownRows(left.size, all)
    // An open build of this spec has comments that are not sent.
    val waits by hub.store.state.select(path) { unsentWait(unsentOn(it.runs, path)) }
    SectionHeader("Tasks · ${specProgress(tasks)}")
    left.take(few).forEach { t ->
        ItemRow(t.text, { shown = t }, RowLead.Ring(if (t.doing) RingState.Working else RingState.Task))
    }
    if (few < left.size) MoreRow("Show ${left.size - few} more", { all = true })
    if (left.isNotEmpty() && !hub.readOnly) BuildAllTasks(hub, path, waits)
    shown?.let { t ->
        val start = {
            hub.track("action:startTask")
            hub.askChat(startTaskPrompt(t, path))
        }
        TaskSheet(t, { shown = null }, start.takeIf { !t.doing && !hub.readOnly }, waits)
    }
}

// waits: why no task can be started now.
@Composable
private fun BuildAllTasks(hub: Hub, path: String, waits: String?) {
    Column(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        waits?.let { Text(it, style = Type.footnote, color = palette.fgMuted) }
        Button("Build all", {
            hub.track("action:buildAll")
            hub.askChat("/build $path")
        }, enabled = waits == null)
    }
}

@Composable
private fun TaskSheet(t: SpecTask, onDismiss: () -> Unit, onStart: (() -> Unit)?, waits: String?) =
    Sheet(onDismiss, if (t.doing) "Task in progress" else "Task", padded = false, full = false) {
        Text(t.text, Modifier.padding(horizontal = Tokens.listPad), style = Type.body, color = palette.fg)
        if (onStart != null) {
            if (waits != null) {
                val pad = Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp8)
                Text(waits, pad, style = Type.footnote, color = palette.fgMuted)
            }
            ButtonRow(Modifier.padding(top = Tokens.sp8)) {
                Button("Start", {
                    onDismiss()
                    onStart()
                }, Modifier.weight(1f), variant = ButtonVariant.Filled, enabled = waits == null, fill = true)
            }
        }
    }

private const val HIGHLIGHT_LIMIT = 400_000
private const val FLASH_MS = 1600L

@Composable
fun CodeView(
    text: String,
    lang: Lang,
    wrap: Boolean,
    line: Int? = null,
    onQuote: ((start: Int, end: Int, text: String) -> Unit)? = null
) {
    val lines = remember(text) { text.split('\n') }
    val spans by androidx.compose.runtime.produceState<List<List<SynSpan>>?>(null, text, lang) {
        value = if (text.length > HIGHLIGHT_LIMIT) null else withContext(Dispatchers.Default) { highlight(text, lang) }
    }
    val scroll = rememberScrollState()
    val target = findingScroll(line ?: 0, lines.size)
    val list = rememberLazyListState(initialFirstVisibleItemIndex = target ?: 0)
    var flash by remember(line) { mutableStateOf(target) }
    LaunchedEffect(line) {
        delay(FLASH_MS)
        flash = null
    }
    val haptic = LocalHapticFeedback.current
    var anchor by remember(text) { mutableStateOf<Int?>(null) }
    var pick by remember(text) { mutableStateOf<IntRange?>(null) }
    val clear = {
        anchor = null
        pick = null
    }
    BackHandler(pick != null, clear)
    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f).padding(vertical = Tokens.sp4), list) {
            itemsIndexed(lines, key = { i, _ -> i }, contentType = { _, _ -> "line" }) { i, l ->
                val picked = pick?.contains(i) == true
                Box(Modifier.background(if (picked || i == flash) palette.accentSoft else Color.Transparent)) {
                    CodeLine(
                        "${i + 1}",
                        spans?.getOrNull(i)?.let { highlighted(l, it) } ?: AnnotatedString(l),
                        wrap = wrap,
                        scroll = scroll,
                        onLongClick = onQuote?.let { {
                            haptic.performHapticFeedback(
                                HapticFeedbackType.LongPress
                            )
                            anchor = i
                            pick = i..i
                        }
                        },
                        onClick = { anchor?.let { a -> pick = minOf(a, i)..maxOf(a, i) } }
                    )
                }
            }
        }
        pick?.let { p ->
            Row(
                Modifier.fillMaxWidth().background(
                    palette.groupCard
                ).padding(horizontal = Tokens.sp4, vertical = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconBtn("close", "Clear the pick", clear)
                Text(
                    if (p.first == p.last) "Line ${p.first + 1}" else "Lines ${p.first + 1}-${p.last + 1}",
                    Modifier.weight(1f),
                    color = palette.fg,
                    style = Type.callout
                )
                Button(
                    "Add to chat",
                    {
                        onQuote?.invoke(
                            p.first + 1,
                            p.last + 1,
                            lines.subList(p.first, p.last + 1).joinToString("\n")
                        )
                        clear()
                    },
                    variant = ButtonVariant.Filled,
                    size = ButtonSize.Sm,
                    icon = "comment"
                )
            }
        }
    }
}

@Composable
fun DiffLinesView(lines: List<DiffLine>, lang: Lang, wrap: Boolean) {
    val scroll = rememberScrollState()
    if (lines.isEmpty()) {
        EmptyState("No changes", small = false)
        return
    }
    LazyColumn(Modifier.fillMaxSize().padding(vertical = Tokens.sp4)) {
        itemsIndexed(
            lines,
            key = { i, _ -> i },
            contentType = { _, _ -> "line" }
        ) { _, l -> DiffCodeLine(l, lang, wrap, scroll) }
    }
}

@Composable
fun NumberedDiffView(rows: List<DiffRow>, lang: Lang, wrap: Boolean, onComment: (DiffRow) -> Unit) {
    val scroll = rememberScrollState()
    val haptic = LocalHapticFeedback.current
    if (rows.isEmpty()) {
        EmptyState("No changes", small = false)
        return
    }
    val digits = (rows.maxOfOrNull { it.no } ?: 0).toString().length
    LazyColumn(Modifier.fillMaxSize().padding(vertical = Tokens.sp4)) {
        itemsIndexed(rows, key = { i, _ -> i }, contentType = { _, _ -> "row" }) { _, r ->
            val long = if (r.line.mark == '@') {
                null
            } else {
                {
                    haptic.performHapticFeedback(
                        HapticFeedbackType.LongPress
                    )
                    onComment(r)
                }
            }
            DiffCodeLine(
                r.line,
                lang,
                wrap,
                scroll,
                onLongClick = long,
                number = if (r.line.mark == '@') "" else "${r.no.toString().padStart(digits)} ${r.line.mark}"
            )
        }
    }
}
