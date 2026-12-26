package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun pageRepo(hub: Hub): String {
    val cwd by hub.store.state.select { st -> shownCwd(st) }
    return cwd?.substringAfterLast('/').orEmpty()
}

// The lines a file gained and lost, as the short text at the end of its row.
@Composable
fun lineCounts(add: Int, del: Int): AnnotatedString = buildAnnotatedString {
    if (add > 0) withStyle(SpanStyle(color = palette.diffAdd)) { append("+$add") }
    if (add > 0 && del > 0) append(" ")
    if (del > 0) withStyle(SpanStyle(color = palette.diffDel)) { append("-$del") }
}

@Composable
fun synColor(s: Syn): Color = when (s) {
    Syn.Keyword -> palette.synKeyword
    Syn.Str -> palette.synString
    Syn.Num -> palette.synNumber
    Syn.Comment -> palette.synComment
    Syn.Type -> palette.synType
    Syn.Property -> palette.synProperty
    Syn.Definition -> palette.synDefinition
    Syn.Operator -> palette.synOperator
    Syn.Invalid -> palette.synInvalid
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

// How strongly an added or removed line is coloured, as on the Mac (diff/view.rs).
private const val LINE_TINT = 0.16f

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
    val c = palette
    val bg = when (mark) { '+' -> c.ok.copy(alpha = LINE_TINT)
        '-' -> c.err.copy(alpha = LINE_TINT)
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
fun DiffFiles(
    files: List<PrFile>,
    diff: String,
    openFile: String?,
    hidden: Set<String>,
    onOpenFile: (String?) -> Unit
) {
    val diffs = rememberDiffs(diff)
    files.forEach { f ->
        if (f.path in hidden) {
            HiddenFileRow(f)
            return@forEach
        }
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
fun DiffFileRow(f: PrFile, changed: Boolean = false, onClick: () -> Unit) = ItemRow(
    f.path.substringAfterLast('/'),
    onClick,
    RowLead.None,
    line = if (changed) "Changed since you read it" else parentOf(f.path),
    time = lineCounts(f.additions, f.deletions)
)

@Composable
private fun HiddenFileRow(f: PrFile) = ListRow(
    f.path.substringAfterLast('/'),
    listOfNotNull(parentOf(f.path).ifEmpty { null }, "Can\u2019t be shown").joinToString(" \u00b7 "),
    stateSlot = false
)

// The rows of a lazy DiffFiles: each file, with the open file's patch lines under it.
sealed interface PatchRow {
    class File(val file: PrFile, val changed: Boolean) : PatchRow
    class Line(val line: DiffLine) : PatchRow
    class More(val n: Int) : PatchRow
}

fun patchRows(
    files: List<PrFile>,
    diffs: Map<String, String>?,
    openFile: String?,
    changed: Set<String> = emptySet()
): List<PatchRow> = buildList {
    for (f in files) {
        add(PatchRow.File(f, f.path in changed))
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
            is PatchRow.File -> DiffFileRow(r.file, r.changed) { onOpenFile(r.file.path.takeIf { it != openFile }) }
            is PatchRow.Line -> DiffCodeLine(r.line, lang, wrap = codeWrap, scroll = scroll)
            is PatchRow.More -> HintLine("${r.n} more lines")
        }
    }
}

@Composable
fun PatchView(patch: String, path: String) {
    val lines = remember(patch) { patchLines(patch) }
    val lang = langOf(path)
    val scroll = rememberScrollState()
    var shown by remember(patch) { mutableIntStateOf(PATCH_LINES) }
    Column(Modifier.padding(bottom = Tokens.sp4)) {
        lines.take(shown).forEach { l -> DiffCodeLine(l, lang, wrap = codeWrap, scroll = scroll) }
        val more = minOf(lines.size - shown, PATCH_LINES)
        if (more > 0) MoreRow("Show $more more lines", { shown += PATCH_LINES }, start = Tokens.listPad)
    }
}
