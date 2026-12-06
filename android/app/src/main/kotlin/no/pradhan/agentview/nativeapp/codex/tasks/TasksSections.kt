package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.SearchRecent
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskChips
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.blankQueries
import no.pradhan.agentview.nativeapp.codex.clearQueries
import no.pradhan.agentview.nativeapp.codex.dayHeading
import no.pradhan.agentview.nativeapp.codex.meetingTitle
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
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

private const val OPEN_DEGREES = 90f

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

internal fun LazyListScope.olderReviewSection(rows: List<Row>, open: Boolean, onToggle: () -> Unit, meetings: List<Row>, now: Long, actions: TaskActions, showProfile: Boolean, onOpen: (Row) -> Unit, onMeeting: (Row) -> Unit) {
    if (rows.isEmpty()) return
    item { SectionHeader("Older to review", rows.size.toString(), open = open, onToggle = onToggle) }
    if (open) reviewSection(null, rows, meetings, now, actions, showProfile, onOpen, onMeeting)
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
        SectionHeader(d.label, d.rows.size.toString(), action = done?.let { t -> { Badge(t, BadgeTone.Quiet) } })
    }
    item {
        Group {
            d.rows.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                TaskRowView(r, now, actions, inDay = d.day != null, pick = pick(r), onOpen = { onOpen(r) })
            }
        }
    }
}

// Meeting actions nobody took, one card per meeting (newest first) with Take it, Not mine and Not mine for all.
// Groups from meetings over a week old sit in a closed "Older than a week" fold, then rows the hub dropped this week in
// a "Dropped after 14 days" fold.
internal fun LazyListScope.unassignedSection(
    rows: List<Row>,
    dropped: List<Row>,
    meetings: List<Row>,
    now: Long,
    actions: TaskActions,
    onMeeting: (Row) -> Unit,
    oldOpen: Boolean,
    onOldToggle: () -> Unit,
    droppedOpen: Boolean,
    onDroppedToggle: () -> Unit
) {
    val groups = unassignedRowGroups(rows, meetings, now)
    val (old, recent) = groups.partition { it.first.old }
    recent.forEach { unassignedGroup(it.first, it.second, meetings, now, actions, onMeeting) }
    if (old.isNotEmpty()) unassignedOld(old, meetings, now, actions, onMeeting, oldOpen, onOldToggle)
    if (dropped.isEmpty()) return
    item(key = "unassigned-dropped") {
        Group {
            ListRow(
                "Dropped after 14 days",
                "${dropped.size} this week",
                leading = {
                    AvIcon(
                        "chevron-right",
                        null,
                        Tokens.icon,
                        Modifier.rotate(if (droppedOpen) OPEN_DEGREES else 0f),
                        tint = av.fgMuted
                    )
                },
                onClick = onDroppedToggle,
                trailing = {
                    Badge(dropped.size.toString(), BadgeTone.Quiet)
                    Button(
                        "Restore all",
                        { actions.restoreAll(dropped) },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            )
        }
    }
    if (droppedOpen) {
        item(key = "unassigned-dropped-rows") {
            Group {
                dropped.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    val m = taskMeeting(r, meetings)
                    ListRow(
                        shownTitle(
                            r
                        ),
                        droppedMeta(m?.let { meetingTitle(it) }, m?.startsAt, r.statusTime, now),
                        trailing = {
                            Button(
                                "Restore",
                                { actions.restore(r) },
                                variant = ButtonVariant.Plain,
                                size = ButtonSize.Sm
                            )
                        }
                    )
                }
            }
        }
    }
}

private fun LazyListScope.unassignedOld(
    old: List<Pair<UnassignedGroup, List<Row>>>,
    meetings: List<Row>,
    now: Long,
    actions: TaskActions,
    onMeeting: (Row) -> Unit,
    oldOpen: Boolean,
    onOldToggle: () -> Unit
) {
    val oldRows = old.flatMap { it.second }
    item(key = "unassigned-old") {
        Group {
            ListRow(
                "Older than a week",
                "${plural(oldRows.size, "action")} from ${plural(old.size, "meeting")}",
                leading = {
                    AvIcon(
                        "chevron-right",
                        null,
                        Tokens.icon,
                        Modifier.rotate(if (oldOpen) OPEN_DEGREES else 0f),
                        tint = av.fgMuted
                    )
                },
                onClick = onOldToggle,
                trailing = {
                    Badge(oldRows.size.toString(), BadgeTone.Quiet)
                    Button(
                        "Not mine for all",
                        { actions.notMineAll(oldRows) },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            )
        }
    }
    if (oldOpen) old.forEach { unassignedGroup(it.first, it.second, meetings, now, actions, onMeeting) }
}

private fun LazyListScope.unassignedGroup(
    g: UnassignedGroup,
    rs: List<Row>,
    meetings: List<Row>,
    now: Long,
    actions: TaskActions,
    onMeeting: (Row) -> Unit
) {
    item(key = "unassigned-${g.meeting ?: "none"}") {
        val m = g.meeting?.let { k -> meetings.firstOrNull { it.key == k } }
        Group {
            ListRow(
                m?.let {
                    meetingTitle(it)
                } ?: "No meeting",
                g.at?.let {
                    dayHeading(it, now)
                },
                leading = { AvIcon("calendar", null, Tokens.icon, tint = av.cMeeting) },
                onClick = m?.let { { onMeeting(it) } },
                trailing = {
                    Button(
                        "Not mine for all",
                        { actions.notMineAll(rs) },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            )
            rs.forEach { r ->
                Hairline()
                ListRow(shownTitle(r), r.at?.let { dayHeading(it, now) }, trailing = {
                    Button("Take it", { actions.accept(r) }, variant = ButtonVariant.Tinted, size = ButtonSize.Sm)
                    Button(
                        "Not mine",
                        { actions.dismiss(r, "Moved to Not mine") },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                })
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
