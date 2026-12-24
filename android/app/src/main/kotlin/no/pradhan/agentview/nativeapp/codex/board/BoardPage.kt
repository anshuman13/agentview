package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PillTabs
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

private const val INFO_MS = 60_000L

// The widths of the grey lines while the Board loads, as parts of the page.
private const val BONE_LONG = 0.75f
private const val BONE_SHORT = 0.55f
private const val BONE_PROJECT = 0.2f
private const val BONE_PAIRS = 4

private val TABS = Column.entries.map { TabItem(it.key, if (it == Column.Unrefined) "Unrefined" else it.label) }

// What the page shows: the synced rows, the profile of a new task and read-only mode.
class BoardData(val state: CodexState, val profile: String?, val readOnly: Boolean)

@Composable
internal fun BoardHeader(
    items: List<ItemRow>,
    place: BoardPlace,
    sheets: BoardSheets,
    readOnly: Boolean,
    onMenu: () -> Unit
) {
    val project = place.rows(items).project
    PageHeader("Board", onMenu = onMenu, trailing = project, trailingDot = project?.let { projectColor(it) }) {
        IconBtn("filter", "Filter by project", { sheets.filter = true }, on = project != null)
        if (!readOnly) IconBtn("add", "New task", { sheets.adding = true })
    }
}

@Composable
private fun rememberCardInfo(card: ItemRow, api: BoardApi): CardInfo? {
    var info by remember(card.key) { mutableStateOf<CardInfo?>(null) }
    val body = infoAsk(listOf(card))
    WhileStarted(body, api) {
        while (true) {
            api.info(body).onSuccess { info = it[card.id] }
            delay(INFO_MS)
        }
    }
    return info
}

@Composable
private fun Bone(part: Float, modifier: Modifier = Modifier) =
    Box(modifier.fillMaxWidth(part).height(Tokens.sp6).background(av.sunken, CircleShape))

@Composable
private fun LoadingRows() = Column(
    Modifier.fillMaxSize().clearAndSetSemantics { contentDescription = "Loading tasks" }
) {
    repeat(BONE_PAIRS * 2) { i ->
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            Box(Modifier.size(Tokens.icon).background(av.sunken, CircleShape))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                Bone(if (i % 2 == 0) BONE_LONG else BONE_SHORT)
                Bone(BONE_PROJECT)
            }
        }
    }
}

// A list keeps its first row in place, so a task that lands above it at the top would stay out of sight.
@Composable
private fun StayAtTop(first: String?, list: LazyListState) = DisposableEffect(first, list) {
    if (list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0) list.requestScrollToItem(0)
    onDispose {}
}

@Composable
private fun BoardList(rows: BoardRows, place: BoardPlace, sheets: BoardSheets, readOnly: Boolean) {
    val tab = place.tab
    val cards = rows.columns.getValue(tab)
    val list = place.lists.getValue(tab)
    StayAtTop(cards.firstOrNull()?.key, list)
    LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        if (cards.isEmpty()) {
            item(key = "none") { Box(Modifier.padding(top = Tokens.sp24)) { EmptyState("No tasks here") } }
        }
        items(cards, key = { it.key }) { card ->
            val move = { sheets.moving = card.key }
            BoardRow(card, tab, rows.project == null, move.takeUnless { readOnly }, { sheets.card = card.key })
        }
    }
}

@Composable
private fun BoardSheetsHost(
    d: BoardData,
    rows: BoardRows,
    place: BoardPlace,
    act: BoardActions,
    api: BoardApi,
    sheets: BoardSheets
) {
    if (sheets.filter) ProjectSheet(rows.projects, rows.project, place::filter) { sheets.filter = false }
    rows.all.firstOrNull { it.key == sheets.moving }?.let { card ->
        StatusSheet(card.column, { act.move(card, it) }) { sheets.moving = null }
    }
    rows.all.firstOrNull { it.key == sheets.card }?.let { card ->
        val delete = { act.remove(card) }
        CardSheet(card, rememberCardInfo(card, api), delete.takeUnless { d.readOnly }, { patch, col ->
            if (col != null) act.move(card, col)
            act.edit(card, patch)
        }) { sheets.card = null }
    }
    if (sheets.adding) {
        AddCardSheet({ col, title ->
            if (act.add(col, title, d.profile ?: "work", rows.project) != null) {
                place.open(col)
                place.lists.getValue(col).requestScrollToItem(0)
            }
        }) { sheets.adding = false }
    }
}

// The Board: a tab for each status and one list of the tasks in it.
@Composable
internal fun BoardPage(
    d: BoardData,
    place: BoardPlace,
    act: BoardActions,
    api: BoardApi,
    sheets: BoardSheets,
    onRetry: () -> Unit
) {
    val rows = place.rows(d.state.items)
    Column(Modifier.fillMaxSize()) {
        PillTabs(TABS, place.tab.key, { key -> Column.of(key)?.let(place::open) })
        when {
            !d.state.loaded -> LoadingRows()
            neverSynced(d.state) -> EmptyState("The Board could not be loaded", "Your tasks are safe.", small = false) {
                Button("Retry", onRetry)
            }
            rows.all.isEmpty() -> EmptyState(
                "No tasks yet",
                "New tasks land in Unrefined backlog.",
                small = false,
                action = if (d.readOnly) {
                    null
                } else {
                    { Button("New task", { sheets.adding = true }, variant = ButtonVariant.Filled) }
                }
            )
            else -> BoardList(rows, place, sheets, d.readOnly)
        }
    }
    BoardSheetsHost(d, rows, place, act, api, sheets)
}
