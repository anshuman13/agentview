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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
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
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.stateLine
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.roundToInt
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow
import no.pradhan.agentview.nativeapp.ui.ItemRow as CardLine

private val PEEK = Tokens.sp16
private val GAP = Tokens.sp4
private val EDGE = Tokens.sp16

// The last card scrolls clear of the add button.
private val BOTTOM = Tokens.fabClear
private const val EDGE_STEP = 24f
private const val FRAME_MS = 16L
private const val INFO_MS = 60_000L
private const val LANE_SEP = "|"

// A drag in progress: the card, the finger in root coordinates, and where it would land. Tiles, drop areas and lane
// scrollers report themselves as they lay out, so the drop place follows the scroll.
class BoardDrag {
    var card by mutableStateOf<ItemRow?>(null)
    var pos by mutableStateOf(Offset.Zero)
    var over by mutableStateOf<Pair<String, Int>?>(null)
    var grab = Offset.Zero
    var width = 0f
    val areas = mutableMapOf<String, Rect>()
    val tiles = mutableMapOf<String, Rect>()
    val lanes = mutableMapOf<String, ScrollState>()
    var stacks: Map<String, List<ItemRow>> = emptyMap()
    var onDrop: (ItemRow, String, Int) -> Unit = { _, _, _ -> }

    fun locate() {
        val key = areas.entries.firstOrNull { it.value.contains(pos) }?.key
        over = key?.let { k ->
            val rest = stacks[k].orEmpty().filter { it.key != card?.key }
            k to rest.count { r -> tiles[r.key]?.let { it.center.y < pos.y } == true }
        }
    }

    fun laneAt(): ScrollState? {
        val area = areas.entries.firstOrNull { (key, r) -> LANE_SEP in key && pos.y in r.top..r.bottom }
        return area?.let { lanes[it.key.substringAfter(LANE_SEP)] }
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
private fun DropLine() = Box(Modifier.fillMaxWidth().height(Tokens.sp2).background(av.focus))

// What the page's parts share: the view, the card info, the drag and the actions.
class BoardScope(
    val view: BoardView,
    val info: Map<String, CardInfo>,
    val readOnly: Boolean,
    val drag: BoardDrag,
    val haptic: HapticFeedback,
    val open: (ItemRow) -> Unit,
    val columnHold: (Column) -> List<RowSwipe>,
) {
    fun context(card: ItemRow) =
        card.repo?.takeIf { Field.Repo in view.fields && view.rows != Rows.Repo }?.let(::repoName)

    fun line(key: String, cards: List<ItemRow>): Pair<Int?, List<ItemRow>> =
        drag.over?.takeIf { it.first == key }?.second to cards.filter { it.key != drag.card?.key }

    // The column's name, its count once it is at its limit, and what its cards spent.
    fun heading(c: Column, cards: List<ItemRow>): String {
        val limit = view.limits[c]
        val full = wip(cards.size, limit)?.text?.takeIf { limit != null && cards.size >= limit }
        val spent = if (Field.Tokens in view.fields) spentChip(cards, info)?.text else null
        return listOfNotNull(c.label, full, spent).joinToString(" · ")
    }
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
                s.info[c.id],
                s.view.fields,
                s.context(c),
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
    lane: String?,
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
            columns.forEach { (c, cards) -> BoardColumn(s, c, cards, lane, Modifier.width(col)) }
        }
    }
}

@Composable
private fun BoardColumn(s: BoardScope, c: Column, cards: List<ItemRow>, lane: String?, modifier: Modifier = Modifier) {
    Column(modifier) {
        GroupHeading(s.heading(c, cards), hold = s.columnHold(c))
        val key = if (lane == null) c.key else c.key + LANE_SEP + lane
        val own = if (lane == null) Modifier.weight(1f).verticalScroll(rememberScrollState()) else Modifier
        CardStack(s, key, cards, own.fillMaxWidth().padding(bottom = if (lane == null) BOTTOM else Tokens.sp8))
    }
}

@Composable
private fun Lanes(s: BoardScope, columns: Map<Column, List<ItemRow>>, modifier: Modifier = Modifier) {
    val all = columns.values.flatten()
    var closed by rememberSaveable { mutableStateOf(listOf<String>()) }
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = BOTTOM)) {
        lanes(all.map { it.toCard() }).forEach { repo ->
            val key = repo.orEmpty()
            val open = key !in closed
            SectionHeader(repo?.let(::repoName) ?: "No repo", null, open, {
                closed = if (open) closed + key else closed - key
            })
            if (open) {
                val scroll = rememberScrollState()
                SideEffect { s.drag.lanes[key] = scroll }
                ColumnsRow(s, columns.mapValues { (_, v) -> v.filter { it.repo == repo } }, scroll, key)
            }
        }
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

@Composable
private fun BoardList(
    s: BoardScope,
    columns: Map<Column, List<ItemRow>>,
    scroll: ScrollState,
    modifier: Modifier = Modifier
) = Column(modifier.fillMaxWidth().verticalScroll(scroll).padding(bottom = BOTTOM)) {
    columns.forEach { (c, cards) ->
        DropPlace(c.key, s.drag)
        Column(Modifier.dropArea(c.key, s.drag)) {
            GroupHeading(s.heading(c, cards), hold = s.columnHold(c))
            ListSection(s, c.key, cards)
        }
    }
}

@Composable
private fun CardRow(s: BoardScope, c: ItemRow) {
    val chip = if (Field.Tokens in s.view.fields) spentChip(listOf(c), s.info) else null
    CardLine(
        c.title?.ifBlank { null } ?: "Untitled",
        { s.open(c) },
        RowLead.Blank,
        Modifier.dragCard(c, s.drag, s.haptic, !s.readOnly),
        line = if (chip?.over == true) stateLine(chip.text, av.warn, s.context(c)) else s.context(c) ?: chip?.text,
        selected = c.key == s.drag.card?.key
    )
}

@Composable
private fun ListSection(s: BoardScope, key: String, cards: List<ItemRow>) {
    val (over, rest) = s.line(key, cards)
    cards.forEach { c ->
        if (over != null && rest.indexOf(c) == over) DropLine()
        CardRow(s, c)
    }
    if (over != null && over >= rest.size) DropLine()
}

private fun edgeStep(p: Float, low: Float, high: Float, edge: Float) = when {
    p > high - edge -> EDGE_STEP
    p < low + edge -> -EDGE_STEP
    else -> 0f
}

@Composable
private fun EdgeScroll(drag: BoardDrag, bounds: Rect, sideways: ScrollState?, down: ScrollState?) {
    val edge = with(LocalDensity.current) { EDGE.toPx() }
    val box by rememberUpdatedState(bounds)
    val across by rememberUpdatedState(sideways)
    val held = drag.card != null
    LaunchedEffect(held) {
        while (held && drag.card != null) {
            val dx = edgeStep(drag.pos.x, box.left, box.right, edge)
            val dy = edgeStep(drag.pos.y, box.top, box.bottom, edge)
            if (dx != 0f) (across ?: drag.laneAt())?.scrollBy(dx)
            if (dy != 0f) down?.scrollBy(dy)
            if (dx != 0f || dy != 0f) drag.locate()
            delay(FRAME_MS)
        }
    }
}

private fun dropAt(card: ItemRow, key: String, index: Int, view: BoardView, act: BoardActions) {
    val parts = key.split(LANE_SEP)
    val col = Column.entries.firstOrNull { it.key == parts[0] } ?: return
    val lane = if (parts.size > 1) Lane.To(parts[1].ifEmpty { null }) else Lane.Keep
    act.move(card, col, index, view, lane)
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

// What the page shows: the synced rows, the Show filter's profile, the time, read-only mode and the card info.
class BoardData(
    val items: List<ItemRow>,
    val briefs: List<ItemRow>,
    val profile: String?,
    val now: Long,
    val readOnly: Boolean,
    val info: Map<String, CardInfo>,
)

// The page's open sheets and dialog: the card sheet, New card and Set limit.
private class BoardSheets {
    var card by mutableStateOf<String?>(null)
    var adding by mutableStateOf(false)
    var limitFor by mutableStateOf<Column?>(null)
}

// What a long press on a column's heading does.
private fun columnHold(c: Column, view: BoardView, act: BoardActions, sheets: BoardSheets) = listOf(
    RowSwipe("Set limit", "dashboard") { sheets.limitFor = c },
    RowSwipe("Hide column", "eye-closed") { act.saveView(view.copy(hidden = view.hidden + c)) }
)

@Composable
private fun BoardBody(
    s: BoardScope,
    all: List<ItemRow>,
    shown: Shown,
    scrolls: Pair<ScrollState, ScrollState>,
    act: BoardActions,
    add: () -> Unit
) {
    if (all.isEmpty()) {
        EmptyState("No cards yet", small = false, action = if (s.readOnly) null else ({ Button("Add a card", add) }))
        return
    }
    val (filled, empty) = Column.entries.filter { it !in s.view.hidden }
        .map { it to shown.columns[it].orEmpty().map { c -> all.first { r -> r.id == c.id } } }
        .partition { it.second.isNotEmpty() }
    val columns = filled.toMap()
    Column(Modifier.fillMaxSize()) {
        EmptyColumns(s, empty.map { it.first })
        when {
            s.view.layout == Layout.List -> BoardList(s, columns, scrolls.second, Modifier.weight(1f))
            s.view.rows == Rows.Repo -> Lanes(s, columns, Modifier.weight(1f))
            else -> ColumnsRow(s, columns, scrolls.first, null, Modifier.weight(1f))
        }
        if (shown.hidden > 0) {
            val show = { act.saveView(s.view.copy(period = Period.All, repo = null)) }
            val text = "${hiddenText(shown.hidden)}, show all"
            if (!s.readOnly) MoreRow(text, show, start = Tokens.listPad)
        }
    }
}

@Composable
private fun DragGhost(s: BoardScope, origin: Offset) {
    val c = s.drag.card ?: return
    val w = with(LocalDensity.current) { s.drag.width.toDp() }
    BoardItem(
        c,
        s.info[c.id],
        s.view.fields,
        s.context(c),
        {},
        Modifier.width(w).offset {
            val p = s.drag.pos - s.drag.grab - origin
            IntOffset(p.x.roundToInt(), p.y.roundToInt())
        }.shadow(Tokens.shadowMd, RoundedCornerShape(Tokens.radiusLg)),
    )
}

@Composable
private fun BoardDialogs(d: BoardData, all: List<ItemRow>, view: BoardView, act: BoardActions, sheets: BoardSheets) {
    val card = all.firstOrNull { it.key == sheets.card }
    if (card != null) {
        val delete = { act.remove(card) }
        CardSheet(card, d.info[card.id], delete.takeUnless { d.readOnly }, { patch, col ->
            if (col != null) act.move(card, col, Int.MAX_VALUE, view)
            act.edit(card, patch)
        }) { sheets.card = null }
    }
    if (sheets.adding) {
        AddCardSheet({ col, title -> act.add(col, title, d.profile ?: "work", view.repo) }) { sheets.adding = false }
    }
    sheets.limitFor?.let { c ->
        TextDialog("Limit for ${c.label}", view.limits[c]?.toString().orEmpty(), "Save", { t ->
            val n = t.trim().toIntOrNull()?.takeIf { it > 0 }
            act.saveView(view.copy(limits = if (n == null) view.limits - c else view.limits + (c to n)))
        }, { sheets.limitFor = null }, detail = "Empty for no limit")
    }
}

// The Board page (web hub/board): columns of cards that move by hand, or the List; Display opens from the page
// header (displayOpen), Add is the FAB.
@Composable
internal fun BoardPage(d: BoardData, act: BoardActions, displayOpen: Boolean, setDisplay: (Boolean) -> Unit) {
    val all = remember(d.items, d.profile) { boardCards(d.items, d.profile) }
    val view = remember(d.briefs) { readView(viewRow(d.briefs)?.str("text")) }
    val shown = remember(all, view, d.now / INFO_MS) {
        viewCards(all.map { it.toCard() }, view.order, view.repo, periodStart(view.period, d.now))
    }
    val sheets = remember { BoardSheets() }
    val drag = remember { BoardDrag() }
    val scrolls = rememberScrollState() to rememberScrollState()
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val s = BoardScope(view, d.info, d.readOnly, drag, LocalHapticFeedback.current, { sheets.card = it.key }) {
        if (d.readOnly) emptyList() else columnHold(it, view, act, sheets)
    }
    drag.stacks = dropStacks(all, shown, view)
    drag.onDrop = { card, key, index -> dropAt(card, key, index, view, act) }
    val list = view.layout == Layout.List
    EdgeScroll(
        drag,
        bounds,
        if (list || view.rows == Rows.Repo) null else scrolls.first,
        if (list) scrolls.second else null
    )
    Box(Modifier.fillMaxSize().onGloballyPositioned { bounds = it.boundsInRoot() }) {
        BoardBody(s, all, shown, scrolls, act) { sheets.adding = true }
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
    BoardDialogs(d, all, view, act, sheets)
    if (displayOpen) {
        DisplaySheet(
            view,
            all.mapNotNull { it.repo }.distinct().sorted(),
            d.readOnly,
            act::saveView
        ) { setDisplay(false) }
    }
}

// The cards each drop area holds, so a drop index counts among the right ones.
private fun dropStacks(all: List<ItemRow>, shown: Shown, view: BoardView): Map<String, List<ItemRow>> {
    val byId = all.associateBy { it.id }
    val columns = Column.entries.filter { it !in view.hidden }.associateWith { c ->
        shown.columns[c].orEmpty().mapNotNull { byId[it.id] }
    }
    if (view.layout == Layout.List || view.rows != Rows.Repo) return columns.mapKeys { it.key.key }
    return lanes(all.map { it.toCard() }).flatMap { r ->
        columns.map { (c, cards) -> c.key + LANE_SEP + r.orEmpty() to cards.filter { it.repo == r } }
    }.toMap()
}
