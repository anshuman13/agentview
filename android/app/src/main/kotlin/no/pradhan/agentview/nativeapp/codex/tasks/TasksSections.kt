package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.search.TaskChips
import no.pradhan.agentview.nativeapp.codex.search.blankQueries
import no.pradhan.agentview.nativeapp.codex.search.clearQueries
import no.pradhan.agentview.nativeapp.codex.search.foundTask
import no.pradhan.agentview.nativeapp.codex.search.queryTitle
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.itemGroup

// The sections of TasksPage, each a run of LazyColumn items.

private const val DONE = "done"

// Search mode: the field, the filter chips, then recent searches or the results, which have a heading when they are
// finished tasks by month.
internal fun LazyListScope.searchSection(search: TaskSearch, hits: List<Pair<String?, List<Row>>>, list: TaskList) {
    item(key = "search") { SearchField(search.query, search.setQuery, "Search tasks", focus = true) }
    item(key = "chips") { TaskChips(search.query, search.setQuery) }
    if (search.query.isBlank()) return recentSection(search)
    for ((month, rows) in hits) {
        if (month != null) item(key = "month-$month") { GroupHeading(month) }
        items(rows, key = { "hit-${it.key}" }) { r ->
            TaskRowView(r, list.now, list.actions, mark = search.query, onOpen = {
                search.setRecent(foundTask(search.recent, search.query, r.key))
                list.links.open(r)
            })
        }
    }
    if (hits.isEmpty()) item(key = "no-hits") { EmptyState("No task matches", icon = "search") }
    val query = search.query.trim()
    item(key = "search-all") { MoreRow("Search everything for \"$query\"", { list.links.searchAll(query) }) }
}

private fun LazyListScope.recentSection(search: TaskSearch) {
    val recent = blankQueries(search.recent.queries, search.query, false)
    if (recent.isEmpty()) return
    item(key = "recent") { GroupHeading("Recent searches") }
    items(recent, key = { "recent-$it" }) { q -> ItemRow(queryTitle(q), { search.setQuery(q) }, RowLead.Blank) }
    item(key = "recent-clear") {
        MoreRow("Clear recent searches", { search.setRecent(clearQueries(search.recent)) })
    }
}

// What a long press on a group's heading does to all of it.
private fun groupHold(group: TaskGroup, rows: List<Row>, list: TaskList): List<RowSwipe> {
    val asked = rows.filter { it.status == "suggested" }
    return when {
        group == TaskGroup.Earlier -> listOf(RowSwipe(ALL_TODAY, "arrow-up") { list.actions.moveToToday(rows) })
        group == TaskGroup.People && asked.size > 1 -> listOf(
            RowSwipe("Confirm all ${asked.size}", "check") { list.actions.acceptAll(asked) },
            RowSwipe("Dismiss all ${asked.size}", "circle-slash") { list.actions.dismissAll(asked) }
        )
        else -> emptyList()
    }
}

private const val ALL_TODAY = "Move all to today"

internal fun LazyListScope.groupSection(group: TaskGroup, rows: List<Row>, list: TaskList) {
    val people = group == TaskGroup.People
    val open = list.isOpen(group.key)
    itemGroup(
        group.title,
        rows,
        { it.key },
        open,
        { if (people && list.links.goThrough != null) list.links.goThrough.invoke() else list.open(group.key) },
        limit = group.limit,
        hold = groupHold(group, rows, list),
        more = { if (people) "Go through $it more" else "Show $it more" }
    ) { r ->
        TaskRowView(
            r,
            list.now,
            list.actions,
            pick = list.pick(r),
            showProfile = list.showProfile,
            onOpen = { list.links.open(r) }
        )
    }
    if (group == TaskGroup.Earlier && open && rows.size > group.limit) {
        item(key = "all-today") { MoreRow(ALL_TODAY, { list.actions.moveToToday(rows) }) }
    }
}

// What was done today is one muted line until it is opened.
internal fun LazyListScope.doneSection(rows: List<Row>, list: TaskList) {
    if (rows.isEmpty()) return
    if (!list.isOpen(DONE)) {
        item(key = DONE) { MoreRow("Show ${rows.size} done today", { list.open(DONE) }, start = Tokens.listPad) }
        return
    }
    item(key = "group-$DONE") { GroupHeading("Done today") }
    items(rows, key = { it.key }) { r ->
        TaskRowView(r, list.now, list.actions, showProfile = list.showProfile, onOpen = { list.links.open(r) })
    }
}
