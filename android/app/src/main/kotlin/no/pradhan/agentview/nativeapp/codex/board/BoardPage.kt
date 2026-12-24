package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.SnapLayoutInfoProvider
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntOffset
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Fab
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.roundToInt
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

private val PEEK = Tokens.sp16
private val GAP = Tokens.sp4
private val EDGE = Tokens.sp16

// The last card scrolls clear of the add button.
private val BOTTOM = Tokens.fabClear
private const val EDGE_STEP = 24f
private const val FRAME_MS = 16L
private const val INFO_MS = 60_000L

// A drag in progress: the card, the finger in root coordinates, and where it would land. Tiles and drop areas report
// themselves as they lay out, so the drop place follows the scroll.
class BoardDrag {
    var card by mutableStateOf<ItemRow?>(null)
    var pos by mutableStateOf(Offset.Zero)
    var over by mutableStateOf<Pair<String, Int>?>(null)
    var grab = Offset.Zero
    var width = 0f
    val areas = mutableMapOf<String, Rect>()
    val tiles = mutableMapOf<String, Rect>()
    var stacks: Map<String, List<ItemRow>> = emptyMap()
    var onDrop: (ItemRow, String, Int) -> Unit = { _, _, _ -> }

    fun locate() {
        val key = areas.entries.firstOrNull { it.value.contains(pos) }?.key
        over = key?.let { k ->
            val rest = stacks[k].orEmpty().filter { it.key != card?.key }
            k to rest.count { r -> tiles[r.key]?.let { it.center.y < pos.y } == true }
        }
    }

    fun start(row: ItemRow, at: Offset) {
        val r = tiles[row.key] ?: return
        card = row
        grab = at
        width = r.width
        pos = r.topLeft + at
        locate()
    }

    fun end(drop: Boolean) {
        val c = card
        val o = over
        card = null
        over = null
        if (drop && c != null && o != null) onDrop(c, o.first, o.second)
    }
}

private fun Modifier.dragCard(card: ItemRow, drag: BoardDrag, haptic: HapticFeedback, on: Boolean): Modifier {
    val placed = onGloballyPositioned { drag.tiles[card.key] = it.boundsInRoot() }
    if (!on) return placed
    return placed.pointerInput(card.key) {
        detectDragGesturesAfterLongPress(
            onDragStart = {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                drag.start(card, it)
            },
            onDrag = { change, by ->
                change.consume()
                drag.pos += by
                drag.locate()
            },
            onDragEnd = { drag.end(true) },
            onDragCancel = { drag.end(false) },
        )
    }
}

// A drop area that leaves the page takes no more drops.
@Composable
private fun DropPlace(key: String, drag: BoardDrag) = DisposableEffect(key, drag) { onDispose { drag.areas -= key } }

private fun Modifier.dropArea(key: String, drag: BoardDrag) =
    onGloballyPositioned { drag.areas[key] = it.boundsInRoot() }

// The line where a dragged card would land, as thick as the web one.
@Composable
private fun DropLine() = Box(Modifier.fillMaxWidth().height(Tokens.sp2).background(av.fg))

// What the page's parts share: the drag and opening a card.
class BoardScope(
    val readOnly: Boolean,
    val drag: BoardDrag,
    val haptic: HapticFeedback,
    val open: (ItemRow) -> Unit,
) {
    fun line(key: String, cards: List<ItemRow>): Pair<Int?, List<ItemRow>> =
        drag.over?.takeIf { it.first == key }?.second to cards.filter { it.key != drag.card?.key }
}

@Composable
private fun CardStack(s: BoardScope, key: String, cards: List<ItemRow>, modifier: Modifier = Modifier) {
    val (over, rest) = s.line(key, cards)
    DropPlace(key, s.drag)
    Column(
        modifier.heightIn(min = Tokens.touch).dropArea(key, s.drag),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        cards.forEach { c ->
            if (over != null && rest.indexOf(c) == over) DropLine()
            BoardItem(
                c,
                { s.open(c) },
                Modifier.dragCard(c, s.drag, s.haptic, !s.readOnly),
                c.key == s.drag.card?.key
            )
        }
        if (over != null && over >= rest.size) DropLine()
    }
}

@Composable
private fun snapTo(scroll: ScrollState, step: Float) = rememberSnapFlingBehavior(
    remember(scroll, step) {
        object : SnapLayoutInfoProvider {
            override fun calculateSnapOffset(velocity: Float): Float {
                val at = scroll.value / step
                val n = if (velocity > 0) ceil(at) else if (velocity < 0) floor(at) else round(at)
                return (n * step).coerceIn(0f, scroll.maxValue.toFloat()) - scroll.value
            }
        }
    }
)

@Composable
private fun ColumnsRow(
    s: BoardScope,
    columns: Map<Column, List<ItemRow>>,
    scroll: ScrollState,
    modifier: Modifier = Modifier,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val col = maxWidth - Tokens.listPad - GAP - PEEK
        val step = with(LocalDensity.current) { (col + GAP).toPx() }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(scroll, flingBehavior = snapTo(scroll, step))
                .padding(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(GAP)
        ) {
            columns.forEach { (c, cards) -> BoardColumn(s, c, cards, Modifier.width(col)) }
        }
    }
}

@Composable
private fun BoardColumn(s: BoardScope, c: Column, cards: List<ItemRow>, modifier: Modifier = Modifier) {
    Column(modifier) {
        GroupHeading(c.label)
        val own = Modifier.weight(1f).verticalScroll(rememberScrollState())
        CardStack(s, c.key, cards, own.fillMaxWidth().padding(bottom = BOTTOM))
    }
}

// The columns without a card, named in one line. A dragged card can be dropped on a name.
@Composable
private fun EmptyColumns(s: BoardScope, columns: List<Column>) {
    if (columns.isEmpty()) return
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        itemVerticalAlignment = Alignment.CenterVertically
    ) {
        Text("Empty:", style = Type.subheadline, color = av.fgMuted)
        columns.forEachIndexed { i, c ->
            val over = s.drag.over?.first == c.key
            DropPlace(c.key, s.drag)
            Box(Modifier.heightIn(min = Tokens.touch).dropArea(c.key, s.drag), contentAlignment = Alignment.Center) {
                Text(
                    if (i < columns.lastIndex) "${c.label}," else c.label,
                    style = Type.subheadline,
                    color = if (over) av.fg else av.fgMuted
                )
            }
        }
    }
}

private fun edgeStep(p: Float, low: Float, high: Float, edge: Float) = when {
    p > high - edge -> EDGE_STEP
    p < low + edge -> -EDGE_STEP
    else -> 0f
}

@Composable
private fun EdgeScroll(drag: BoardDrag, bounds: Rect, sideways: ScrollState) {
    val edge = with(LocalDensity.current) { EDGE.toPx() }
    val box by rememberUpdatedState(bounds)
    val held = drag.card != null
    LaunchedEffect(held) {
        while (held && drag.card != null) {
            val dx = edgeStep(drag.pos.x, box.left, box.right, edge)
            if (dx != 0f) {
                sideways.scrollBy(dx)
                drag.locate()
            }
            delay(FRAME_MS)
        }
    }
}

@Composable
internal fun rememberCardInfo(cards: List<ItemRow>, api: BoardApi): Map<String, CardInfo> {
    var info by remember { mutableStateOf<Map<String, CardInfo>>(emptyMap()) }
    val body = infoAsk(cards)
    WhileStarted(body, api) {
        while (true) {
            api.info(body).onSuccess { info = it }
            delay(INFO_MS)
        }
    }
    return info
}

// What the page shows: the synced rows, the profile of a new card, read-only mode and the card info.
class BoardData(
    val items: List<ItemRow>,
    val briefs: List<ItemRow>,
    val profile: String?,
    val readOnly: Boolean,
    val info: Map<String, CardInfo>,
)

// The page's open sheets and dialog: the card sheet and New card.
private class BoardSheets {
    var card by mutableStateOf<String?>(null)
    var adding by mutableStateOf(false)
}

@Composable
private fun BoardBody(
    s: BoardScope,
    all: List<ItemRow>,
    shown: Map<Column, List<ItemRow>>,
    scroll: ScrollState,
    add: () -> Unit
) {
    if (all.isEmpty()) {
        EmptyState("No cards yet", small = false, action = if (s.readOnly) null else ({ Button("Add a card", add) }))
        return
    }
    Column(Modifier.fillMaxSize()) {
        EmptyColumns(s, shown.filterValues { it.isEmpty() }.keys.toList())
        ColumnsRow(s, shown.filterValues { it.isNotEmpty() }, scroll, Modifier.weight(1f))
    }
}

@Composable
private fun DragGhost(s: BoardScope, origin: Offset) {
    val c = s.drag.card ?: return
    val w = with(LocalDensity.current) { s.drag.width.toDp() }
    BoardItem(
        c,
        {},
        Modifier.width(w).offset {
            val p = s.drag.pos - s.drag.grab - origin
            IntOffset(p.x.roundToInt(), p.y.roundToInt())
        }.shadow(Tokens.shadowMd, RoundedCornerShape(Tokens.radiusLg)),
    )
}

@Composable
private fun BoardDialogs(d: BoardData, all: List<ItemRow>, project: String?, act: BoardActions, sheets: BoardSheets) {
    val card = all.firstOrNull { it.key == sheets.card }
    if (card != null) {
        val delete = { act.remove(card) }
        CardSheet(card, d.info[card.id], delete.takeUnless { d.readOnly }, { patch, col ->
            if (col != null) act.move(card, col, Int.MAX_VALUE, project)
            act.edit(card, patch)
        }) { sheets.card = null }
    }
    if (sheets.adding) {
        AddCardSheet({ col, title -> act.add(col, title, d.profile ?: "work", project) }) { sheets.adding = false }
    }
}

// The Board page: columns of cards that move by hand; Display opens from the page header (displayOpen), Add is the FAB.
@Composable
internal fun BoardPage(d: BoardData, act: BoardActions, displayOpen: Boolean, setDisplay: (Boolean) -> Unit) {
    val all = remember(d.items) { boardCards(d.items) }
    val cards = remember(all) { all.map { it.toCard() } }
    val view = remember(d.briefs) { readView(viewRow(d.briefs)?.str("text")) }
    val project = remember(cards, view) { shownProject(cards, view) }
    val shown = remember(all, cards, view) {
        val byId = all.associateBy { it.id }
        viewCards(cards, view).mapValues { (_, column) -> column.mapNotNull { byId[it.id] } }
    }
    val sheets = remember { BoardSheets() }
    val drag = remember { BoardDrag() }
    val scroll = rememberScrollState()
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val s = BoardScope(d.readOnly, drag, LocalHapticFeedback.current) { sheets.card = it.key }
    drag.stacks = shown.mapKeys { it.key.key }
    drag.onDrop = { card, key, index ->
        Column.entries.firstOrNull { it.key == key }?.let { act.move(card, it, index, project) }
    }
    EdgeScroll(drag, bounds, scroll)
    Box(Modifier.fillMaxSize().onGloballyPositioned { bounds = it.boundsInRoot() }) {
        BoardBody(s, all, shown, scroll) { sheets.adding = true }
        DragGhost(s, bounds.topLeft)
        if (!d.readOnly && all.isNotEmpty()) {
            Fab(
                "add",
                "Add card",
                { sheets.adding = true },
                Modifier.align(Alignment.BottomEnd).padding(end = Tokens.sp8, bottom = Tokens.sp8)
            )
        }
    }
    BoardDialogs(d, all, project, act, sheets)
    if (displayOpen) DisplaySheet(project, projects(cards), d.readOnly, act::saveView) { setDisplay(false) }
}
