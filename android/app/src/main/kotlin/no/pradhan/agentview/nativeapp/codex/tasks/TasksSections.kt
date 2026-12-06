package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.SearchRecent
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskChips
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.blankQueries
import no.pradhan.agentview.nativeapp.codex.clearQueries
import no.pradhan.agentview.nativeapp.codex.meetings.actionGroups
import no.pradhan.agentview.nativeapp.codex.meetings.actionMeta
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.queryTitle
import no.pradhan.agentview.nativeapp.codex.reviewHeader
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.taskMeeting
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// The sections of TasksPage (CodexPages.kt), each a run of LazyColumn items.

// Search mode: the field, filter chips, recent searches, then results. True when results showed, so the page stops
// there.
internal fun LazyListScope.taskSearchSection(
    query: String,
    setQuery: (String) -> Unit,
    recent: SearchRecent,
    onRecent: (SearchRecent) -> Unit,
    selecting: Boolean,
    hit: List<Row>,
    now: Long,
    actions: TaskActions,
    onOpen: (Row) -> Unit,
    onFound: (Row) -> Unit,
    onSearchAll: (String) -> Unit
): Boolean {
    item { SearchField(query, setQuery, "Search tasks") }
    item { TaskChips(query, setQuery) }
    val recentQueries = blankQueries(recent.queries, query, selecting)
    if (recentQueries.isNotEmpty()) {
        item {
            SectionHeader("Recent searches") {
                Button("Clear", { onRecent(clearQueries(recent)) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            }
        }
        item {
            Group {
                recentQueries.forEachIndexed { i, q ->
                    if (i > 0) Hairline()
                    ListRow(
                        queryTitle(q),
                        leading = { AvIcon("history", null, tint = av.fgMuted) },
                        lines = 1,
                        onClick = { setQuery(q) }
                    )
                }
            }
        }
    }
    if (query.isBlank()) return false
    item { SectionHeader("Results", hit.size.takeIf { it > 0 }?.toString()) }
    if (hit.isEmpty()) {
        item {
            EmptyState("No task matches", icon = "search")
        }
    } else {
        item {
            Group {
                hit.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    TaskRowView(r, now, actions, mark = query, onOpen = {
                        onFound(r)
                        onOpen(r)
                    })
                }
            }
        }
    }
    item {
        Group {
            ListRow("Search everything for \"${query.trim()}\"", leading = {
                AvIcon("search", null, Tokens.iconMd, tint = av.fgMuted)
            }, onClick = { onSearchAll(query.trim()) })
        }
    }
    return true
}

internal fun LazyListScope.tagsRow(tags: List<String>, onTag: (String) -> Unit) {
    if (tags.isEmpty()) return
    item {
        LazyRow(
            Modifier.padding(vertical = Tokens.sp2),
            contentPadding = PaddingValues(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            items(tags) { t -> Chip("#$t", { onTag(t) }) }
        }
    }
}

internal fun LazyListScope.overdueSection(
    rows: List<Row>,
    now: Long,
    actions: TaskActions,
    selecting: Boolean,
    pick: (Row) -> RowPick?,
    onOpen: (Row) -> Unit
) {
    if (rows.isEmpty()) return
    item {
        SectionHeader(
            "Overdue",
            rows.size.toString(),
            action = if (!selecting) {
                (
                    {
                        Button("Move all to today", {
                            actions.moveToToday(rows)
                        }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                    }
                    )
            } else {
                null
            }
        )
    }
    item {
        Group {
            rows.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                TaskRowView(r, now, actions, pick = pick(r), onOpen = { onOpen(r) })
            }
        }
    }
}

internal fun LazyListScope.doneSection(
    rows: List<Row>,
    open: Boolean,
    onToggle: () -> Unit,
    now: Long,
    actions: TaskActions,
    onOpen: (Row) -> Unit
) {
    if (rows.isEmpty()) return
    item {
        SectionHeader(
            "Done",
            rows.size.toString(),
            open = open,
            onToggle = onToggle,
            action = if (open) {
                (
                    {
                        Button("Clear", { actions.clear(rows) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                    }
                    )
            } else {
                null
            }
        )
    }
    if (open) {
        item {
            Group {
                rows.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    TaskRowView(r, now, actions, onOpen = { onOpen(r) })
                }
            }
        }
    }
}

internal fun LazyListScope.daySection(
    d: Day,
    now: Long,
    actions: TaskActions,
    pick: (Row) -> RowPick?,
    onOpen: (Row) -> Unit,
    done: String? = null
) {
    item(key = "tasks-${d.key}") {
        var all by rememberSaveable(d.key) { mutableStateOf(false) }
        // A source group shows its newest rows, then "N more"; a header counts only a cut group (web DayGroup).
        val cut = d.key.startsWith("src:") && !all && d.rows.size > SOURCE_MORE
        val rows = if (cut) d.rows.take(SOURCE_MORE) else d.rows
        Column {
            SectionHeader(
                d.label,
                d.rows.size.toString().takeIf { cut },
                action = done?.let { t -> { Badge(t, BadgeTone.Quiet) } }
            )
            Group {
                rows.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    TaskRowView(r, now, actions, inDay = d.day != null, pick = pick(r), onOpen = { onOpen(r) })
                }
            }
            if (cut) {
                Button(
                    "${d.rows.size - SOURCE_MORE} more",
                    { all = true },
                    Modifier.padding(start = Tokens.listPad),
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm
                )
            }
        }
    }
}

internal fun LazyListScope.reviewSection(label: String?, rows: List<Row>, meetings: List<Row>, now: Long, actions: TaskActions, showProfile: Boolean, onOpen: (Row) -> Unit, onMeeting: (Row) -> Unit) {
    if (rows.isEmpty()) return
    if (label != null) item { SectionHeader(label, rows.size.toString()) }
    actionGroups(rows).forEach { g ->
        val first = g.rows[0]
        val meeting = taskMeeting(first, meetings, withDeleted = true)
        val header = reviewHeader(first, meeting)
        item(g.key) {
            val copyText = rememberCopyText()
            val uri = LocalUriHandler.current
            Column {
                SectionHeader(
                    header,
                    action = meeting?.let { m ->
                        {
                            Button(
                                "Open meeting",
                                { onMeeting(m) },
                                variant = ButtonVariant.Plain,
                                size = ButtonSize.Sm
                            )
                        }
                    }
                )
                Group {
                    g.rows.forEachIndexed { i, r ->
                        if (i > 0) Hairline()
                        val meta = actionMeta(
                            r,
                            now,
                            r.text?.takeIf { it.isNotEmpty() },
                            if (showProfile) profileLabel(r.profile) else null
                        )
                        val inMeeting = !r.meetingId.isNullOrEmpty()
                        ListRow(
                            shownTitle(r),
                            meta,
                            onClick = { onOpen(r) },
                            state = { Badge("To review", BadgeTone.Waiting) },
                            trailing = {
                                Button(
                                    "Mine",
                                    { actions.accept(r) },
                                    variant = ButtonVariant.Plain,
                                    size = ButtonSize.Sm
                                )
                            },
                            menu = { close ->
                                MenuItem("Not mine", "circle-slash", {
                                    close()
                                    actions.dismiss(r, if (inMeeting) "Moved to Not mine" else "Dismissed")
                                })
                                if (!inMeeting) {
                                    safeHref(r.sourceUrl)?.let { href ->
                                        MenuItem("Open source", "link-external", {
                                            close()
                                            uri.openUri(href)
                                        })
                                    }
                                    r.draft?.takeIf {
                                        it.isNotBlank()
                                    }?.let { d ->
                                        MenuItem("Copy draft", "copy", {
                                            close()
                                            copyText(d, "Draft")
                                        })
                                    }
                                }
                            }
                        )
                    }
                }
                if (g.rows.size > 1) {
                    Row(
                        Modifier.padding(start = Tokens.listPad),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                    ) {
                        Button("Confirm all ${g.rows.size}", {
                            actions.acceptAll(g.rows)
                        }, variant = ButtonVariant.Filled, size = ButtonSize.Sm)
                        Button("Dismiss all ${g.rows.size}", {
                            actions.dismissAll(g.rows)
                        }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                    }
                }
            }
        }
    }
}
