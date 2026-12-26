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
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.TabItem
import io.github.anshuman13.tilework.Tabs
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// The widths of the grey lines while the Board loads, as parts of the page.
private const val BONE_LONG = 0.75f
private const val BONE_SHORT = 0.55f
private const val BONE_PROJECT = 0.2f
private const val BONE_PAIRS = 4

private val TABS = Column.entries.map { TabItem(it.key, if (it == Column.Unrefined) "Unrefined" else it.label) }

// Where the Board leads: a task, and a new one.
class BoardLinks(val open: (ItemRow) -> Unit, val add: () -> Unit, val retry: () -> Unit)

// Where a project leads: back, itself under a new name, a task, and a new task in it.
class ProjectLinks(
    val back: () -> Unit,
    val renamed: (String) -> Unit,
    val open: (ItemRow) -> Unit,
    val add: (String) -> Unit
)

@Composable
internal fun BoardHeader(
    items: List<ItemRow>,
    place: BoardPlace,
    sheets: BoardSheets,
    onAdd: (() -> Unit)?,
    onMenu: () -> Unit
) {
    val project = place.rows(items).project
    PageHeader("Board", onMenu = onMenu, trailing = project) {
        IconBtn("filter", "Filter by project", { sheets.filter = true }, on = project != null)
        if (onAdd != null) IconBtn("add", "New task", onAdd)
    }
}

@Composable
private fun Bone(part: Float, modifier: Modifier = Modifier) =
    Box(modifier.fillMaxWidth(part).height(Tokens.sp6).background(palette.sunken, CircleShape))

@Composable
internal fun LoadingRows(what: String) = Column(
    Modifier.fillMaxSize().clearAndSetSemantics { contentDescription = what }
) {
    repeat(BONE_PAIRS * 2) { i ->
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            Box(Modifier.size(Tokens.icon).background(palette.sunken, CircleShape))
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
private fun BoardList(
    rows: BoardRows,
    place: BoardPlace,
    readOnly: Boolean,
    onMove: (ItemRow) -> Unit,
    onOpen: (ItemRow) -> Unit
) {
    val tab = place.tab
    val cards = rows.columns.getValue(tab)
    val list = place.lists.getValue(tab)
    StayAtTop(cards.firstOrNull()?.key, list)
    LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        if (cards.isEmpty()) {
            item(key = "none") { Box(Modifier.padding(top = Tokens.sp24)) { EmptyState("No tasks here") } }
        }
        items(cards, key = { it.key }) { card ->
            val move = { onMove(card) }
            val project = if (rows.project == null) rows.projectOf(card) else null
            val under = rows.subtasks(card)
            val done = if (under.isEmpty()) null else progressOf(under).let { "${it.done}/${it.total}" }
            val note = listOfNotNull(project, done).joinToString(" · ").ifEmpty { null }
            BoardRow(card, tab, note, move.takeUnless { readOnly }, { onOpen(card) })
        }
    }
}

// The Board: a tab for each status and one list of the tasks in it.
@Composable
internal fun BoardPage(
    st: CodexState,
    readOnly: Boolean,
    place: BoardPlace,
    act: BoardActions,
    sheets: BoardSheets,
    links: BoardLinks
) {
    val rows = place.rows(st.items)
    Column(Modifier.fillMaxSize()) {
        Tabs(TABS, place.tab.key, { key -> Column.of(key)?.let(place::open) }, pills = true)
        when {
            !st.loaded -> LoadingRows("Loading tasks")
            neverSynced(
                st
            ) -> EmptyState("The Board could not be loaded", hint = "Your tasks are safe.", small = false) {
                Button("Retry", links.retry)
            }
            rows.all.isEmpty() -> EmptyState(
                "No tasks yet",
                hint = "New tasks land in Unrefined backlog.",
                small = false,
                action = if (readOnly) {
                    null
                } else {
                    { Button("New task", links.add, variant = ButtonVariant.Filled) }
                }
            )
            else -> BoardList(rows, place, readOnly, { sheets.moving = it.key }, links.open)
        }
    }
    if (sheets.filter) ProjectSheet(rows.projects, rows.project, place::filter, { sheets.filter = false })
    rows.all.firstOrNull { it.key == sheets.moving }?.let { card ->
        StatusSheet(card.column, { act.move(card, it) }) { sheets.moving = null }
    }
}
