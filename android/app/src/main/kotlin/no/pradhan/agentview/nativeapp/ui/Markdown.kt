package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.Heading
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Link
import io.github.anshuman13.tilework.Table
import io.github.anshuman13.tilework.color
import io.github.anshuman13.tilework.motionOff
import io.github.anshuman13.tilework.rememberCopyText

import android.util.LruCache
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private const val PARSED_CACHE_SIZE = 64

// Opens a file path named in inline code or a link, at its line; set by a chat, so file paths elsewhere stay plain.
val LocalOpenFile = staticCompositionLocalOf<((String, Int?) -> Unit)?> { null }

// Types a shell command into the chat's terminal; set by a chat outside read-only mode, so code blocks elsewhere offer
// only Copy.
val LocalRunShell = staticCompositionLocalOf<((String) -> Unit)?> { null }

// Colours a code block's text by its language; the app shell provides it so ui needs no feature code.
val LocalCodeColors = staticCompositionLocalOf<(@Composable (text: String, lang: String) -> AnnotatedString)?> { null }

// Shows a closed mermaid block as a diagram card; set by a chat for assistant replies, so other Markdown keeps the code
// block.
val LocalDiagramCard = staticCompositionLocalOf<(@Composable (src: String) -> Unit)?> { null }

// The search that found a text in this message: the line with its first word stands out and comes into view.
val LocalFoundQuery = compositionLocalOf<FoundQuery?> { null }

// The block with that line.
private val LocalFoundBlock = compositionLocalOf<MdBlock?> { null }

@Composable
private fun queryIn(b: MdBlock) = LocalFoundQuery.current?.takeIf { LocalFoundBlock.current === b }

// How much around a found line comes into view with it.
private const val FOUND_ROOM = 200f

// A text in which what the query marks stands out, if it is there.
@Composable
fun FoundText(
    text: AnnotatedString,
    query: FoundQuery?,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.body,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    softWrap: Boolean = true,
    onTextLayout: (TextLayoutResult) -> Unit = {}
) {
    val line = remember(text.text, query) { query?.within(text.text) }
    val mark = av.accentSoft
    val shown = remember(text, line, mark) {
        if (line == null) {
            text
        } else {
            buildAnnotatedString {
                append(text)
                addStyle(SpanStyle(background = mark), line.first, line.last + 1)
            }
        }
    }
    val into = remember { BringIntoViewRequester() }
    var laid by remember { mutableStateOf<TextLayoutResult?>(null) }
    LaunchedEffect(line, laid?.lineCount) {
        val box = laid?.takeIf { line != null && line.first < it.layoutInput.text.length }?.getBoundingBox(line!!.first)
        if (box != null) into.bringIntoView(box.inflate(FOUND_ROOM))
    }
    Text(
        shown,
        modifier.bringIntoViewRequester(into),
        style = style,
        maxLines = maxLines,
        overflow = overflow,
        softWrap = softWrap,
        onTextLayout = {
            laid = it
            onTextLayout(it)
        }
    )
}

@Composable
fun inlineText(inlines: List<Inline>): AnnotatedString {
    val c = av
    val code = SpanStyle(fontFamily = MonoFont, fontSize = Tokens.fsSubheadline, background = c.hover)
    val link = TextLinkStyles(SpanStyle(color = c.link, textDecoration = TextDecoration.Underline))
    val open = LocalOpenFile.current
    return remember(inlines, c, open) {
        fun fileLink(target: String, isLink: Boolean = false) = open?.let { o ->
            filePath(
                target,
                isLink
            )?.let { f ->
                LinkAnnotation.Clickable(target, link) {
                    o(f.path, f.line)
                }
            }
        }
        buildAnnotatedString {
            fun walk(list: List<Inline>) {
                for (i in list) when (i) {
                    is Inline.Text -> append(i.text)
                    is Inline.Code -> fileLink(i.text)?.let {
                        withLink(it) { withStyle(code) { append(i.text) } }
                    } ?: withStyle(code) { append(i.text) }
                    is Inline.Strong -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { walk(i.children) }
                    is Inline.Emph -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { walk(i.children) }
                    is Inline.Strike -> withStyle(
                        SpanStyle(textDecoration = TextDecoration.LineThrough)
                    ) { walk(i.children) }
                    is Inline.Link -> withLink(
                        fileLink(decodedTarget(i.url), true) ?: LinkAnnotation.Url(i.url, link)
                    ) { walk(i.children) }
                    Inline.Break -> append('\n')
                }
            }
            walk(inlines)
        }
    }
}

const val MARKDOWN_STREAM_MS = 100L
private val parsed = LruCache<String, List<MdBlock>>(PARSED_CACHE_SIZE)

// Parses off the main thread. While `streaming` the text is re-parsed at most every MARKDOWN_STREAM_MS; a finished
// message is parsed once.
// `fresh` marks a message that arrived while its chat was showing: all its blocks count as new, so its opening words
// fade.
@Composable
fun Markdown(
    text: String,
    modifier: Modifier = Modifier,
    streaming: Boolean = false,
    reading: Boolean = false,
    fresh: Boolean = false,
    muted: Boolean = false
) {
    val latest by rememberUpdatedState(text to streaming)
    val blocks by produceState(parsed.get(text)) {
        var last = 0L
        snapshotFlow { latest }.collect { (_, live) ->
            if (live) delay(last + MARKDOWN_STREAM_MS - System.currentTimeMillis())
            val (t, still) = latest
            last = System.currentTimeMillis()
            value = parsed.get(t)
                ?: withContext(Dispatchers.Default) { parseMarkdown(t) }.also { if (!still) parsed.put(t, it) }
        }
    }
    val fade = streaming && !motionOff()
    blocks?.let {
        val query = LocalFoundQuery.current
        val at = remember(it, query) { query?.let { q -> foundBlock(it, q.text) } }
        CompositionLocalProvider(
            LocalStreamFade provides fade,
            LocalFreshBlock provides fresh,
            LocalFoundBlock provides at
        ) {
            MdBlocks(it, modifier, reading, muted)
        }
    }
}

// Text that is parsed already: it has its height in the first layout.
@Composable
fun Markdown(blocks: List<MdBlock>) = MdBlocks(blocks)

@Composable
private fun MdBlocks(
    blocks: List<MdBlock>,
    modifier: Modifier = Modifier,
    reading: Boolean = false,
    muted: Boolean = false
) {
    val parentFresh = LocalFreshBlock.current
    val seen = remember { blocks.size }
    Column(modifier) {
        blocks.forEachIndexed { i, b ->
            // Like web margins: a heading keeps a wider gap above it and a narrow one below.
            val top = when { i == 0 -> 0.dp
                b is MdBlock.Heading -> Tokens.mdHeadGap
                blocks[i - 1] is MdBlock.Heading -> Tokens.sp4
                else -> Tokens.mdGap }
            Box(Modifier.padding(top = top)) {
                CompositionLocalProvider(
                    LocalFreshBlock provides (parentFresh || i >= seen)
                ) { MdBlockView(b, reading, muted) }
            }
        }
    }
}

@Composable
private fun MdBlockView(b: MdBlock, reading: Boolean, muted: Boolean) {
    val color = when {
        muted -> av.fgMuted
        else -> av.fg
    }
    val body = (if (reading) Type.reading else Type.body).copy(color = color)
    when (b) {
        is MdBlock.Para -> FoundText(fadedText(inlineText(b.inlines), body.color), queryIn(b), style = body)
        is MdBlock.Heading -> FoundText(
            fadedText(inlineText(b.inlines), body.color),
            queryIn(b),
            style = if (reading) {
                body.copy(
                    fontWeight = FontWeight.Bold,
                    fontSize = if (b.level <= 1) body.fontSize * 1.25f else body.fontSize
                )
            } else {
                (
                    if (b.level <= 1) {
                        Type.headline.copy(
                            fontSize = Tokens.fsXl
                        )
                    } else {
                        Type.headline
                    }
                    ).copy(color = body.color)
            },
        )
        is MdBlock.Code -> {
            val card = LocalDiagramCard.current
            if (card != null && b.closed && b.lang.equals("mermaid", ignoreCase = true)) {
                card(
                    b.text
                )
            } else {
                CodeBlock(b.text, b.lang, query = queryIn(b))
            }
        }
        is MdBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(Tokens.bar).fillMaxHeight().background(av.borderStrong))
            MdBlocks(b.blocks, Modifier.padding(start = Tokens.sp6), reading, muted = true)
        }
        is MdBlock.Items -> Column(verticalArrangement = Arrangement.spacedBy(Tokens.mdItemGap)) {
            b.items.forEachIndexed { n, item ->
                Row {
                    Text(
                        if (b.ordered) "${b.start + n}." else "•",
                        style = body,
                        color = av.fgMuted,
                        modifier = Modifier.width(Tokens.leadWidth).padding(start = Tokens.sp2)
                    )
                    MdBlocks(item, Modifier.weight(1f), reading, muted)
                }
            }
        }
        MdBlock.Rule -> HorizontalDivider(color = av.border, thickness = Tokens.hairline)
        is MdBlock.Table -> TableView(b)
    }
}

@Composable
fun CodeBlock(
    text: String,
    lang: String = "",
    modifier: Modifier = Modifier,
    runnable: Boolean = true,
    query: FoundQuery? = null
) {
    val copyText = rememberCopyText()
    val run = LocalRunShell.current?.takeIf { runnable && runsInTerminal(lang) }
    val colors = LocalCodeColors.current
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val scroll = rememberScrollState()
    Column(modifier.fillMaxWidth().clip(shape).border(BorderStroke(Tokens.hairline, av.border), shape)) {
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.sp6, end = Tokens.sp2),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(lang, style = Type.caption, color = av.fgMuted, modifier = Modifier.weight(1f))
            if (run != null) IconBtn("play", "Run in terminal", { run(text.trim()) })
            IconBtn("copy", "Copy code", { copyText(text, "Code") })
        }
        val code = colors?.invoke(text, lang) ?: AnnotatedString(text)
        FoundText(
            code,
            query,
            style = Mono.copy(color = av.fg),
            softWrap = codeWrap,
            modifier = Modifier.fillMaxWidth()
                .then(if (codeWrap) Modifier else Modifier.edgeFade(scroll).horizontalScroll(scroll))
                .padding(Tokens.sp6),
        )
    }
}

// Fades the side a horizontal scroller can still move toward, so a cut-off line reads as continuing.
internal fun Modifier.edgeFade(state: ScrollState): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val w = Tokens.sp12.toPx()
        if (state.value > 0) {
            drawRect(
                Brush.horizontalGradient(listOf(Color.Transparent, Color.Black), endX = w),
                size = Size(w, size.height),
                blendMode = BlendMode.DstIn
            )
        }
        if (state.value < state.maxValue) {
            val x = size.width - w
            drawRect(
                Brush.horizontalGradient(listOf(Color.Black, Color.Transparent), startX = x, endX = size.width),
                topLeft = Offset(x, 0f),
                size = Size(w, size.height),
                blendMode = BlendMode.DstIn
            )
        }
    }

// Fades the last line of a text that is cut there.
internal fun Modifier.bottomFade(): Modifier =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        val h = Tokens.sp12.toPx()
        val y = size.height - h
        drawRect(
            Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = y, endY = size.height),
            topLeft = Offset(0f, y),
            size = Size(size.width, h),
            blendMode = BlendMode.DstIn
        )
    }

@Composable
private fun TableView(t: MdBlock.Table) {
    val query = queryIn(t)
    val cols = maxOf(t.header.size, t.rows.maxOfOrNull { it.size } ?: 0)
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        val rows = (if (t.header.isEmpty()) emptyList() else listOf(t.header)) + t.rows
        rows.forEachIndexed { r, row ->
            Row {
                for (c in 0 until cols) {
                    val head = r == 0 && t.header.isNotEmpty()
                    val style = Type.subheadline.copy(color = av.fg)
                    FoundText(
                        inlineText(row.getOrElse(c) { emptyList() }),
                        query,
                        style = if (head) style.copy(fontWeight = FontWeight.SemiBold) else style,
                        modifier = Modifier.width(
                            Tokens.tableCell
                        ).padding(top = Tokens.sp4, bottom = Tokens.sp4, end = Tokens.sp6),
                    )
                }
            }
            HorizontalDivider(
                Modifier.width(Tokens.tableCell * cols),
                color = if (r == 0 && t.header.isNotEmpty()) av.borderStrong else av.border,
                thickness = Tokens.hairline
            )
        }
    }
}
