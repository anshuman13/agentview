package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.error
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun pageRepo(hub: Hub): String {
    val cwd by hub.store.state.select { st -> shownCwd(st) }
    return cwd?.substringAfterLast('/').orEmpty()
}

@Composable
fun PageBody(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().background(av.bg)) { content() }
}

@Composable
fun Hint(text: String, color: Color = av.fgMuted) {
    Text(
        text,
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.subheadline,
        color = color
    )
}

@Composable
fun ErrorHint(text: String) { if (text.isNotEmpty()) Hint(text, av.err) }

// A page's request: still loading, what failed with one way on, or a line over data that is there from an earlier load.
@Composable
fun LoadState(what: String, load: Loaded<*>, onRetry: () -> Unit) = when {
    load.data == null && load.error.isEmpty() -> Loading("Loading $what…")
    load.data == null -> FailedState("Could not load $what", onRetry, details = load.error)
    load.error.isNotEmpty() -> MoreRow("Not updated, try again", onRetry, start = Tokens.listPad)
    else -> Unit
}

@Composable
fun openLink(): (String) -> Unit {
    val uri = LocalUriHandler.current
    return { url -> runCatching { uri.openUri(url) } }
}

// The lines a file gained and lost, as the short text at the end of its row.
@Composable
fun lineCounts(add: Int, del: Int): AnnotatedString = buildAnnotatedString {
    if (add > 0) withStyle(SpanStyle(color = av.diffAdd)) { append("+$add") }
    if (add > 0 && del > 0) append(" ")
    if (del > 0) withStyle(SpanStyle(color = av.diffDel)) { append("-$del") }
}

@Composable
fun synColor(s: Syn): Color = when (s) {
    Syn.Keyword -> av.synKeyword
    Syn.Str -> av.synString
    Syn.Num -> av.synNumber
    Syn.Comment -> av.synComment
    Syn.Type -> av.synType
    Syn.Property -> av.synProperty
    Syn.Definition -> av.synDefinition
    Syn.Operator -> av.synOperator
    Syn.Invalid -> av.synInvalid
}

// Each kind's colour; comments are italic.
@Composable
fun synStyles(): Map<Syn, SpanStyle> = Syn.entries.associateWith {
    SpanStyle(
        color = synColor(it),
        fontStyle = if (it == Syn.Comment) androidx.compose.ui.text.font.FontStyle.Italic else null
    )
}

@Composable
fun highlighted(line: String, spans: List<SynSpan>): AnnotatedString {
    val styles = synStyles()
    return buildAnnotatedString {
        append(line)
        for (s in spans) if (s.end <= line.length) addStyle(styles.getValue(s.syn), s.start, s.end)
    }
}

@Composable
fun CodeLine(
    number: String,
    text: AnnotatedString,
    mark: Char = ' ',
    wrap: Boolean,
    scroll: ScrollState,
    gutter: Dp = Tokens.sp24,
    longLabel: String? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null
) {
    val c = av
    val bg = when (mark) { '+' -> c.diffAddSoft
        '-' -> c.diffDelSoft
        '@' -> c.hover
        else -> Color.Transparent }
    Row(
        Modifier.fillMaxWidth().background(bg).then(
            if (onLongClick != null) {
                Modifier.combinedClickable(
                    onLongClickLabel = longLabel,
                    onLongClick = onLongClick,
                    onClick = onClick ?: {}
                )
            } else {
                Modifier
            }
        ).then(if (wrap) Modifier else Modifier.horizontalScroll(scroll))
    ) {
        Text(
            number,
            Modifier.widthIn(min = gutter).padding(start = Tokens.sp4, end = Tokens.sp4),
            style = Mono,
            color = c.fgMuted,
            maxLines = 1
        )
        Text(text, style = Mono, color = if (mark == '@') c.fgMuted else c.fg, softWrap = wrap)
    }
}

@Composable
fun DiffCodeLine(
    l: DiffLine,
    lang: Lang,
    wrap: Boolean,
    scroll: ScrollState,
    gutter: Dp = Tokens.sp24,
    onLongClick: (() -> Unit)? = null,
    number: String? = null
) {
    val text = if (l.mark == '@') {
        AnnotatedString(l.text)
    } else {
        highlighted(
            l.text,
            remember(l, lang) {
                highlightLine(l.text, lang).first
            }
        )
    }
    val shown = number ?: if (l.mark == '@') "" else l.mark.toString()
    CodeLine(shown, text, l.mark, wrap, scroll, gutter, "Comment", onLongClick)
}

private const val PATCH_LINES = 400

@Composable
fun DiffFiles(files: List<PrFile>, diff: String, openFile: String?, onOpenFile: (String?) -> Unit) {
    val diffs = rememberDiffs(diff)
    files.forEach { f ->
        val shown = openFile == f.path
        DiffFileRow(f) { onOpenFile(if (shown) null else f.path) }
        if (shown) diffs?.let { PatchView(it[f.path] ?: "No diff", f.path) }
    }
}

// A diff can be megabytes; it is split by file off the main thread, and is null until then.
@Composable
fun rememberDiffs(diff: String?): Map<String, String>? =
    produceState<Map<String, String>?>(null, diff) {
        value = diff?.let { withContext(Dispatchers.Default) { splitDiff(it) } }
    }.value

// A changed file: its name, its folder and its lines at the right. A tap shows or hides its diff under it.
@Composable
fun DiffFileRow(f: PrFile, onClick: () -> Unit) = ItemRow(
    f.path.substringAfterLast('/'),
    onClick,
    RowLead.None,
    line = parentOf(f.path),
    time = lineCounts(f.additions, f.deletions)
)

// The rows of a lazy DiffFiles: each file, with the open file's patch lines under it.
sealed interface PatchRow {
    class File(val file: PrFile) : PatchRow
    class Line(val line: DiffLine) : PatchRow
    class More(val n: Int) : PatchRow
}

fun patchRows(files: List<PrFile>, diffs: Map<String, String>?, openFile: String?): List<PatchRow> = buildList {
    for (f in files) {
        add(PatchRow.File(f))
        if (f.path != openFile || diffs == null) continue
        val lines = patchLines(diffs[f.path] ?: "No diff")
        lines.take(PATCH_LINES).forEach { add(PatchRow.Line(it)) }
        if (lines.size > PATCH_LINES) add(PatchRow.More(lines.size - PATCH_LINES))
    }
}

// DiffFiles as lazy items, so a long patch composes only the lines on screen.
fun LazyListScope.lazyDiffFiles(
    rows: List<PatchRow>,
    openFile: String?,
    scroll: ScrollState,
    onOpenFile: (String?) -> Unit
) {
    val lang = langOf(openFile.orEmpty())
    items(rows, contentType = { it::class.simpleName }) { r ->
        when (r) {
            is PatchRow.File -> DiffFileRow(r.file) { onOpenFile(r.file.path.takeIf { it != openFile }) }
            is PatchRow.Line -> DiffCodeLine(r.line, lang, wrap = codeWrap, scroll = scroll)
            is PatchRow.More -> Hint("${r.n} more lines")
        }
    }
}

@Composable
fun PatchView(patch: String, path: String) {
    val lines = remember(patch) { patchLines(patch) }
    val lang = langOf(path)
    val scroll = rememberScrollState()
    Column(Modifier.padding(bottom = Tokens.sp4)) {
        lines.take(PATCH_LINES).forEach { l -> DiffCodeLine(l, lang, wrap = codeWrap, scroll = scroll) }
        if (lines.size > PATCH_LINES) Hint("${lines.size - PATCH_LINES} more lines")
    }
}
