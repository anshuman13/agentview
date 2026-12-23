package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.SearchRecent
import no.pradhan.agentview.nativeapp.codex.SelectionBar
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskMenu
import no.pradhan.agentview.nativeapp.codex.chosenRows
import no.pradhan.agentview.nativeapp.codex.isLateRow
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.codex.taskSearchRows
import no.pradhan.agentview.nativeapp.codex.togglePick
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Tokens

// The search of the Tasks page: whether it is on, what is typed, and what was searched before.
internal class TaskSearch(
    val on: Boolean,
    val query: String,
    val setQuery: (String) -> Unit,
    val recent: SearchRecent,
    val setRecent: (SearchRecent) -> Unit
)

// The picked rows; keys is null while none are being picked.
internal class TaskPicks(val keys: Set<String>?, val set: (Set<String>?) -> Unit)

// Where the Tasks page leads. goThrough opens the screen that goes through what people asked; without it the whole
// group opens in the list. focus is the key of the group to scroll to.
internal class TaskLinks(
    val open: (Row) -> Unit,
    val searchAll: (String) -> Unit,
    val goThrough: (() -> Unit)? = null,
    val focus: String? = null,
    val focused: () -> Unit = {},
    val retry: () -> Unit = {}
)

// What to do next, by when: what is late, today, what people ask, then the rest.
@Composable
internal fun TasksPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    search: TaskSearch,
    picks: TaskPicks,
    links: TaskLinks
) {
    val groups = remember(st.items, profile, now / MINUTE_MS) { taskGroups(st.items, profile, now) }
    val done = remember(st.items, profile, now / MINUTE_MS) { split(st.items, profile, now).doneToday }
    val hits = remember(st.items, profile, search.query) { taskSearchRows(st.items, profile, search.query) }
    val chosen = chosenRows(groups.values.flatten().filter { it.status == "open" }, picks.keys)
    KeepPicks(chosen, picks)
    val list = rememberLazyListState()
    FocusGroup(links, list)
    ShowSearch(search.on, list)
    var opened by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val shown = TaskList(now, actions, links, picks.takeUnless { search.on }, profile == null, opened) { opened += it }
    Box(Modifier.fillMaxSize()) {
        // The last rows clear the bar that is there while you pick.
        val under = if (picks.keys != null) Tokens.fab + Tokens.sp16 else Tokens.sp16
        LazyColumn(Modifier.fillMaxSize(), list, PaddingValues(bottom = under)) {
            if (search.on) {
                searchSection(search, hits, shown)
                if (search.query.isNotBlank()) return@LazyColumn
            }
            openTasks(groups, neverSynced(st), shown)
            doneSection(done, shown)
        }
        if (picks.keys != null && !search.on) PickBar(chosen, picks, now, actions)
    }
}

private fun LazyListScope.openTasks(groups: Map<TaskGroup, List<Row>>, failed: Boolean, shown: TaskList) {
    groups.forEach { (group, rows) -> groupSection(group, rows, shown) }
    if (groups.isEmpty()) item(key = "clear") { if (failed) NotLoaded(shown.links.retry) else NoTasks() }
}

@Composable
private fun NoTasks() = EmptyState(
    "No open tasks",
    "Write one below, such as \"call the bank tomorrow 10\"",
    icon = "pass",
    small = false
)

@Composable
private fun NotLoaded(onRetry: () -> Unit) = EmptyState(
    "Could not load the tasks",
    "What you add is kept on this phone",
    small = false
) { Button("Try again", onRetry, variant = ButtonVariant.Filled) }

// The list keeps its first row in place, so the search field that joins above it would stay out of sight.
@Composable
private fun ShowSearch(on: Boolean, list: LazyListState) = LaunchedEffect(on) { if (on) list.scrollToItem(0) }

@Composable
private fun FocusGroup(links: TaskLinks, list: LazyListState) = LaunchedEffect(links.focus) {
    val focus = links.focus ?: return@LaunchedEffect
    TaskGroup.entries.firstOrNull { it.key == focus }?.let { scrollToKey(list, "group-${it.title}") }
    links.focused()
}

// What each section of the list needs: the time, what a row does, and which groups are open.
internal class TaskList(
    val now: Long,
    val actions: TaskActions,
    val links: TaskLinks,
    val picks: TaskPicks?,
    val showProfile: Boolean,
    private val opened: List<String>,
    val open: (String) -> Unit
) {
    fun isOpen(key: String) = key in opened

    // A task that is not confirmed yet is not picked with the others.
    fun pick(r: Row): RowPick? {
        val p = picks?.takeIf { r.status == "open" } ?: return null
        return RowPick(p.keys != null, p.keys?.contains(r.key) == true) { p.set(togglePick(p.keys, r.key)) }
    }
}

// A picked row that has left the list is not picked any more.
@Composable
private fun KeepPicks(chosen: List<Row>, picks: TaskPicks) {
    val keys = picks.keys
    LaunchedEffect(chosen.size, keys?.size) {
        if (keys != null && chosen.size != keys.size) picks.set(chosen.map { it.key }.toSet())
    }
}

@Composable
private fun BoxScope.PickBar(
    chosen: List<Row>,
    picks: TaskPicks,
    now: Long,
    actions: TaskActions
) = SelectionBar(
    chosen.size,
    { kind ->
        actions.bulk(chosen, kind)
        picks.set(null)
    },
    { picks.set(null) },
    Modifier.align(Alignment.BottomCenter),
    menu = chosen.singleOrNull()?.let { r ->
        {
                close ->
            val leave = {
                close()
                picks.set(null)
            }
            TaskMenu(r, isLateRow(r, now), leave, actions)
        }
    }
)

private const val SCROLL_PAGES = 30

private suspend fun scrollToKey(list: LazyListState, key: String) {
    repeat(SCROLL_PAGES) {
        val hit = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
        if (hit != null) {
            list.scrollToItem(hit.index)
            return
        }
        if (!list.canScrollForward) return
        list.scrollBy(list.layoutInfo.viewportSize.height.toFloat())
    }
}
