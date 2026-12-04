package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import no.pradhan.agentview.nativeapp.codex.meetings.actionGroups
import no.pradhan.agentview.nativeapp.codex.meetings.actionMeta
import no.pradhan.agentview.nativeapp.codex.meetings.meetingGroupTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.meetings.isBlock
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.delay
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.input.ImeAction
import no.pradhan.agentview.nativeapp.ui.rememberSettled
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.LocalCardGroups
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

@Composable
internal fun TasksPage(st: CodexState, profile: String?, now: Long, actions: TaskActions, searching: Boolean, query: String, recent: SearchRecent, onRecent: (SearchRecent) -> Unit, setQuery: (String) -> Unit, onOpen: (Row) -> Unit, onTag: (String) -> Unit, picked: Set<String>?, setPicked: (Set<String>?) -> Unit, onMeeting: (Row) -> Unit, focus: String?, onFocused: () -> Unit, onFound: (Row) -> Unit, board: Boolean, setBoard: (Boolean) -> Unit, onSearchAll: (String) -> Unit) {
    val s = remember(st.items, profile, now / 60_000) { split(st.items, profile, now) }
    val days = remember(s) { taskDays(s, now) }
    val list = androidx.compose.foundation.lazy.rememberLazyListState()
    var unassignedOpen by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(focus) {
        if (focus == null) return@LaunchedEffect
        if (focus == "unassigned") unassignedOpen = true
        scrollToKey(list, "tasks-$focus")
        onFocused()
    }
    var jump by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(jump) { jump?.let { scrollToKey(list, "tasks-$it"); jump = null } }
    val meetings = remember(st.meetings, profile) { uniqueEvents(st.meetings.filter { !it.deleted && it.startsAt != null && matchesProfile(profile, it) && !isBlock(it) }) }
    val cells = remember(s, meetings) { weekStrip((s.today + s.later).map { PlainRow(it.key, it.at, status = it.status, rank = it.rank) }, meetings.map { PlainRow(it.key, it.startsAt) }, now) }
    val showBoard = board && !searching && picked == null
    val boardRows = remember(s, meetings, showBoard) { if (showBoard) boardRows(s, meetings, now) else null }
    val tags = remember(st.items, profile) { allTags(st.items, profile).take(12) }
    var doneOpen by rememberSaveable { mutableStateOf(false) }
    var olderOpen by rememberSaveable { mutableStateOf(false) }
    var unassignedOldOpen by rememberSaveable { mutableStateOf(false) }
    var droppedOpen by remember { mutableStateOf(false) }
    val showProfile = profile == null
    val hit = remember(st.items, profile, query) { taskSearchRows(st.items, profile, query) }
    val review = s.review.filter { !queued(it) }
    val fresh = review.filter { now - it.statusTime < DAY_MS }
    val older = review.filter { now - it.statusTime >= DAY_MS }
    val pickable = remember(s, days) { s.overdue + days.flatMap { it.rows } }
    val chosen = pickable.filter { picked != null && it.key in picked }
    LaunchedEffect(chosen.size, picked?.size) { if (picked != null && chosen.size != picked.size) setPicked(chosen.map { it.key }.toSet()) }
    val pick = { r: Row -> if (searching) null else RowPick(picked != null, picked?.contains(r.key) == true) { setPicked(((picked ?: emptySet()).let { if (r.key in it) it - r.key else it + r.key })) } }
    Box(Modifier.fillMaxSize()) {
    CompositionLocalProvider(LocalCardGroups provides true) { LazyColumn(Modifier.fillMaxSize(), state = list) {
        if (searching) item {
            SearchField(query, setQuery, "Search tasks")
        }
        if (searching) item { TaskChips(query, setQuery) }
        val recentQueries = if (searching) blankQueries(recent.queries, query, picked != null) else emptyList()
        if (recentQueries.isNotEmpty()) {
            item { SectionHeader("Recent searches") { Button("Clear", { onRecent(clearQueries(recent)) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) } }
            item { Group { recentQueries.forEachIndexed { i, q -> if (i > 0) Hairline(); ListRow(queryTitle(q), leading = { AvIcon("history", null, tint = av.fgMuted) }, lines = 1, onClick = { setQuery(q) }) } } }
        }
        if (searching && query.isNotBlank()) {
            item { SectionHeader("Results", hit.size.takeIf { it > 0 }?.toString()) }
            if (hit.isEmpty()) item { EmptyState("No task matches", icon = "search") } else item { Group { hit.forEachIndexed { i, r -> if (i > 0) Hairline(); TaskRowView(r, now, actions, mark = query, onOpen = { onFound(r); onOpen(r) }) } } }
            item { Group { ListRow("Search everything for \"${query.trim()}\"", leading = { AvIcon("search", null, Tokens.iconMd, tint = av.fgMuted) }, onClick = { onSearchAll(query.trim()) }) } }
            return@LazyColumn
        }
        if (boardRows != null) item(key = "tasks-board") {
            WeekBoard(boardRows, now, actions, pick, onOpen, onMeeting) { setBoard(false); jump = it }
        }
        if (!searching && boardRows == null) item(key = "tasks-strip") {
            WeekStrip(cells, picked?.let { chosen.size }) { i ->
                val c = cells[i]
                if (picked != null) { actions.moveToDay(chosen, c.day, if (i == 0) "Today" else dayHeading(c.day, now)); setPicked(null) }
                else jump = stripTarget(days, c.day)
            }
        }
        if (tags.isNotEmpty() && !searching) item {
            androidx.compose.foundation.lazy.LazyRow(Modifier.padding(vertical = Tokens.sp2), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Tokens.listPad), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                items(tags) { t -> Chip("#$t", { onTag(t) }) }
            }
        }
        if (s.overdue.isNotEmpty() && boardRows == null) {
            item { SectionHeader("Overdue", s.overdue.size.toString(), action = if (picked == null) ({ Button("Move all to today", { actions.moveToToday(s.overdue) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }) else null) }
            item { Group { s.overdue.forEachIndexed { i, r -> if (i > 0) Hairline(); TaskRowView(r, now, actions, pick = pick(r), onOpen = { onOpen(r) }) } } }
        }
        if (boardRows == null) days.firstOrNull()?.takeIf { it.rows.isNotEmpty() }?.let { d -> daySection(d, now, actions, pick, onOpen, if (d.key == "today") todayDone(s, now) else null) }
        reviewSection(null, fresh, st.meetings, now, actions, showProfile, onOpen, onMeeting)
        if (older.isNotEmpty()) {
            item { SectionHeader("Older to review", older.size.toString(), open = olderOpen, onToggle = { olderOpen = !olderOpen }) }
            if (olderOpen) reviewSection(null, older, st.meetings, now, actions, showProfile, onOpen, onMeeting)
        }
        if (boardRows == null) days.drop(1).filter { it.rows.isNotEmpty() }.forEach { d -> daySection(d, now, actions, pick, onOpen) }
        if (boardRows == null && s.overdue.isEmpty() && days.all { it.rows.isEmpty() } && review.isEmpty()) item {
            val next = meetingsOf(st.meetings, profile, now).nextLater
            EmptyState(next?.let { "All clear. Next: ${whenText(it.startsAt!!, now)} ${it.title}" } ?: "All clear", icon = "pass", small = false)
        }
        if (s.unassigned.isNotEmpty() || s.dropped.isNotEmpty()) {
            item(key = "tasks-unassigned") { SectionHeader("Unassigned", s.unassigned.size.takeIf { it > 0 }?.toString(), open = unassignedOpen, onToggle = { unassignedOpen = !unassignedOpen }) }
            if (unassignedOpen) unassignedSection(s.unassigned, s.dropped, st.meetings, now, actions, onMeeting, unassignedOldOpen, { unassignedOldOpen = !unassignedOldOpen }, droppedOpen) { droppedOpen = !droppedOpen }
        }
        if (s.doneToday.isNotEmpty()) {
            item { SectionHeader("Done", s.doneToday.size.toString(), open = doneOpen, onToggle = { doneOpen = !doneOpen }, action = if (doneOpen) ({ Button("Clear", { actions.clear(s.doneToday) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }) else null) }
            if (doneOpen) item { Group { s.doneToday.forEachIndexed { i, r -> if (i > 0) Hairline(); TaskRowView(r, now, actions, onOpen = { onOpen(r) }) } } }
        }
        item { androidx.compose.foundation.layout.Spacer(Modifier.padding(bottom = Tokens.fab + Tokens.sp16)) }
    } }
    if (picked != null && !searching) SelectionBar(
        chosen.size, { kind -> actions.bulk(chosen, kind); setPicked(null) }, { setPicked(null) }, Modifier.align(Alignment.BottomCenter),
        menu = chosen.singleOrNull()?.let { r -> { close -> TaskMenu(r, isLateRow(r, now), { close(); setPicked(null) }, actions) { onOpen(r) } } },
    )
    }
}

// Pages down the list until the item with this key is on screen, then puts it at the top.
private suspend fun scrollToKey(list: androidx.compose.foundation.lazy.LazyListState, key: String) {
    repeat(30) {
        val hit = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
        if (hit != null) { list.scrollToItem(hit.index); return }
        if (!list.canScrollForward) return
        list.scrollBy(list.layoutInfo.viewportSize.height.toFloat())
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.daySection(d: Day, now: Long, actions: TaskActions, pick: (Row) -> RowPick?, onOpen: (Row) -> Unit, done: String? = null) {
    item(key = "tasks-${d.key}") { SectionHeader(d.label, d.rows.size.toString(), action = done?.let { t -> { Badge(t, BadgeTone.Quiet) } }) }
    item { Group { d.rows.forEachIndexed { i, r -> if (i > 0) Hairline(); TaskRowView(r, now, actions, inDay = d.day != null, pick = pick(r), onOpen = { onOpen(r) }) } } }
}

// Meeting actions nobody took, one card per meeting (newest first) with Take it, Not mine and Not mine for all.
// Groups from meetings over a week old sit in a closed "Older than a week" fold, then rows the hub dropped this week in a "Dropped after 14 days" fold.
private fun androidx.compose.foundation.lazy.LazyListScope.unassignedSection(rows: List<Row>, dropped: List<Row>, meetings: List<Row>, now: Long, actions: TaskActions, onMeeting: (Row) -> Unit, oldOpen: Boolean, onOldToggle: () -> Unit, droppedOpen: Boolean, onDroppedToggle: () -> Unit) {
    val groups = unassignedRowGroups(rows, meetings, now)
    val (old, recent) = groups.partition { it.first.old }
    recent.forEach { unassignedGroup(it.first, it.second, meetings, now, actions, onMeeting) }
    if (old.isNotEmpty()) unassignedOld(old, meetings, now, actions, onMeeting, oldOpen, onOldToggle)
    if (dropped.isEmpty()) return
    item(key = "unassigned-dropped") {
        Group {
            ListRow("Dropped after 14 days", "${dropped.size} this week",
                leading = { AvIcon("chevron-right", null, Tokens.icon, Modifier.rotate(if (droppedOpen) 90f else 0f), tint = av.fgMuted) },
                onClick = onDroppedToggle,
                trailing = {
                    Badge(dropped.size.toString(), BadgeTone.Quiet)
                    Button("Restore all", { actions.restoreAll(dropped) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
        }
    }
    if (droppedOpen) item(key = "unassigned-dropped-rows") {
        Group {
            dropped.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                val m = r.meetingId?.takeIf { it.isNotEmpty() }?.let { id -> meetings.firstOrNull { !it.deleted && it.profile == r.profile && it.id == id } }
                ListRow(shownTitle(r), droppedMeta(m?.let { it.title ?: "Meeting" }, m?.startsAt, r.statusTime, now), trailing = {
                    Button("Restore", { actions.restore(r) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.unassignedOld(old: List<Pair<UnassignedGroup, List<Row>>>, meetings: List<Row>, now: Long, actions: TaskActions, onMeeting: (Row) -> Unit, oldOpen: Boolean, onOldToggle: () -> Unit) {
    val oldRows = old.flatMap { it.second }
    item(key = "unassigned-old") {
        Group {
            ListRow("Older than a week", "${plural(oldRows.size, "action")} from ${plural(old.size, "meeting")}",
                leading = { AvIcon("chevron-right", null, Tokens.icon, Modifier.rotate(if (oldOpen) 90f else 0f), tint = av.fgMuted) },
                onClick = onOldToggle,
                trailing = {
                    Badge(oldRows.size.toString(), BadgeTone.Quiet)
                    Button("Not mine for all", { actions.notMineAll(oldRows) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
        }
    }
    if (oldOpen) old.forEach { unassignedGroup(it.first, it.second, meetings, now, actions, onMeeting) }
}

private fun androidx.compose.foundation.lazy.LazyListScope.unassignedGroup(g: UnassignedGroup, rs: List<Row>, meetings: List<Row>, now: Long, actions: TaskActions, onMeeting: (Row) -> Unit) {
    item(key = "unassigned-${g.meeting ?: "none"}") {
        val m = g.meeting?.let { k -> meetings.firstOrNull { it.key == k } }
        Group {
            ListRow(m?.let { g.title ?: "Meeting" } ?: "No meeting", g.at?.let { dayHeading(it, now) }, leading = { AvIcon("calendar", null, Tokens.icon, tint = av.cMeeting) },
                onClick = m?.let { { onMeeting(it) } },
                trailing = { Button("Not mine for all", { actions.notMineAll(rs) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) })
            rs.forEach { r ->
                Hairline()
                ListRow(shownTitle(r), r.at?.let { dayHeading(it, now) }, trailing = {
                    Button("Take it", { actions.accept(r) }, variant = ButtonVariant.Tinted, size = ButtonSize.Sm)
                    Button("Not mine", { actions.dismiss(r, "Moved to Not mine") }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.reviewSection(label: String?, rows: List<Row>, meetings: List<Row>, now: Long, actions: TaskActions, showProfile: Boolean, onOpen: (Row) -> Unit, onMeeting: (Row) -> Unit) {
    if (rows.isEmpty()) return
    if (label != null) item { SectionHeader(label, rows.size.toString()) }
    actionGroups(rows).forEach { g ->
        val first = g.rows[0]
        val meeting = first.meetingId?.takeIf { it.isNotEmpty() }?.let { id -> meetings.firstOrNull { it.profile == first.profile && it.id == id } }
        val header = when {
            !first.meetingId.isNullOrEmpty() -> "Is this yours? · ${meetingGroupTitle(meeting?.title, first.people)}"
            isSaid(first) -> "You said · ${channelOf(first).label}"
            else -> "Is this yours? · ${channelOf(first).label}"
        }
        item(g.key) {
            val clip = LocalClipboardManager.current
            val uri = LocalUriHandler.current
            Column {
                SectionHeader(header, action = meeting?.let { m -> { Button("Open meeting", { onMeeting(m) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) } })
                Group {
                    g.rows.forEachIndexed { i, r ->
                        if (i > 0) Hairline()
                        val meta = actionMeta(r, now, r.text?.takeIf { it.isNotEmpty() }, if (showProfile) profileLabel(r.profile) else null)
                        val inMeeting = !r.meetingId.isNullOrEmpty()
                        ListRow(shownTitle(r), meta, onClick = { onOpen(r) },
                            state = { Badge("To review", BadgeTone.Waiting) },
                            trailing = { Button("Mine", { actions.accept(r) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) },
                            menu = { close ->
                                MenuItem("Not mine", "circle-slash", { close(); actions.dismiss(r, if (inMeeting) "Moved to Not mine" else "Dismissed") })
                                if (!inMeeting) {
                                    safeHref(r.sourceUrl)?.let { href -> MenuItem("Open source", "link-external", { close(); uri.openUri(href) }) }
                                    r.draft?.takeIf { it.isNotBlank() }?.let { d -> MenuItem("Copy draft", "copy", { close(); clip.setText(AnnotatedString(d)); actions.say("Draft copied") }) }
                                }
                            })
                    }
                }
                if (g.rows.size > 1) Row(Modifier.padding(start = Tokens.listPad), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                    Button("Confirm all ${g.rows.size}", { actions.acceptAll(g.rows) }, variant = ButtonVariant.Filled, size = ButtonSize.Sm)
                    Button("Dismiss all ${g.rows.size}", { actions.dismissAll(g.rows) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                }
            }
        }
    }
}

@Composable
internal fun TagPage(st: CodexState, tag: String, now: Long, actions: TaskActions, onOpen: (Row) -> Unit) {
    val rows = remember(st.items, tag) { tagTasks(st.items, tag) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SectionHeader("#$tag", rows.size.toString()) }
        if (rows.isEmpty()) item { EmptyState("No open tasks with #$tag", icon = "checklist") }
        else item { Group { rows.forEachIndexed { i, r -> if (i > 0) Hairline(); TaskRowView(r, now, actions, onOpen = { onOpen(r) }) } } }
    }
}

@Composable
internal fun GoalsPage(st: CodexState, profile: String?, now: Long, actions: TaskActions, goals: GoalActions, onOpen: (Row) -> Unit, onAddTask: (Row) -> Unit) {
    val weeks = remember(st.items, profile, now / 60_000) { goalHistory(st.items, now, profile) }
    var renaming by remember { mutableStateOf<Row?>(null) }
    var text by rememberSaveable { mutableStateOf("") }
    var pick by rememberSaveable { mutableStateOf(WORK) }
    val target = profile ?: pick
    val full = remember(st.items, target, now / 60_000) { goalsOf(st.items, now, target).size >= MAX_GOALS }
    val add = { if (goals.add(text, target)) text = "" }
    LazyColumn(Modifier.fillMaxSize()) {
        if (!full) item {
            if (profile == null) Row(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                Chip("Work", { pick = WORK }, on = pick == WORK, tone = ChipTone.Work)
                Chip("Personal", { pick = PERSONAL }, on = pick == PERSONAL, tone = ChipTone.Personal)
            }
            TextField(text, { text = it }, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), singleLine = true, placeholder = "Add a goal for this week",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }))
        }
        if (weeks.isEmpty()) item { EmptyState("No goals yet", "Set up to $MAX_GOALS goals for this week in the field above", icon = "target") }
        weeks.forEach { w ->
            item { SectionHeader(w.label) }
            w.goals.forEach { g ->
                val tasks = goalTasks(st.items, g)
                val p = goalProgress(st.items, g)
                val thisWeek = w.start == weekStart(now)
                val past = w.start < weekStart(now)
                val blocked = if (thisWeek) moveBlock(st.items, g, now) else if (past) reopenBlock(st.items, g, now) else null
                item {
                    Group(Modifier.padding(bottom = Tokens.sp4)) {
                        ListRow(g.title ?: "", listOfNotNull(if (profile == null) profileLabel(g.profile) else null, if (p.total > 0) "${p.done}/${p.total}" else null).joinToString(" · ").ifEmpty { null }, trailing = {
                            MoreButton { close ->
                                if (!past) MenuItem("Add task", "add", { close(); onAddTask(g) })
                                MenuItem("Rename", "edit", { close(); renaming = g })
                                if (thisWeek) MenuItem(blocked ?: "Move to next week", "arrow-right", {
                                    close()
                                    val at = dayPlus(weekStart(now), 7)
                                    val old = g.at
                                    if (goals.move(g, at)) actions.undoable("Moved to next week") { goals.move(g, old) }
                                }, enabled = blocked == null)
                                if (past) MenuItem(blocked ?: "Reopen this week", "discard", { close(); goals.reopen(g) }, enabled = blocked == null)
                                MenuSeparator()
                                MenuItem("Delete", "trash", { close(); goals.remove(g) }, danger = true)
                            }
                        })
                        tasks.forEach { t -> Hairline(); TaskRowView(t, now, actions, onOpen = { onOpen(t) }) }
                        if (tasks.isEmpty()) {
                            Hairline()
                            EmptyState("No tasks yet", "Tasks linked to this goal show here", icon = "target",
                                action = if (past) null else ({ Button("Add task", { onAddTask(g) }, variant = ButtonVariant.Tinted, size = ButtonSize.Sm, icon = "add") }))
                        }
                    }
                }
            }
        }
    }
    renaming?.let { g -> TextDialog("Rename goal", g.title ?: "", "Save", { goals.rename(g, it) }, { renaming = null }, maxLength = 120) }
}

// Profile only under Show All, then the task state (Overdue in the error colour), then the snippet (web Search.tsx hitMeta).
@Composable
private fun hitMeta(h: Hit, all: Boolean, mark: String) = buildAnnotatedString {
    hitParts(h, all).forEachIndexed { i, p ->
        if (i > 0) append(" · ")
        if (p == "Overdue" && p == h.state) withStyle(SpanStyle(color = av.err)) { append(p) } else if (p == h.snippet) append(bolded(p, mark)) else append(p)
    }
}

// A recent query with its filter tokens (is:, due:, @, #) in the accent colour (web .sr-tok).
@Composable
private fun queryTitle(q: String) = buildAnnotatedString {
    Regex("""\s+|\S+""").findAll(q).forEach { m -> if (Regex("""^(is:|due:|@|#)\S""", RegexOption.IGNORE_CASE).containsMatchIn(m.value)) withStyle(SpanStyle(color = av.accent)) { append(m.value) } else append(m.value) }
}

// web TaskChips: the filter chips, on when the token is in the query; a tap adds or removes it.
@Composable
private fun TaskChips(query: String, onChange: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp3), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
        TASK_CHIPS.forEach { (token, label) -> Chip(label, { onChange(toggleToken(query, token)) }, on = hasToken(query, token)) }
    }
}

@Composable
internal fun SearchPage(st: CodexState, profile: String?, query: String, onQuery: (String) -> Unit, scope: String, onScope: (String) -> Unit, onOpen: (Row) -> Unit, onMeeting: (Row) -> Unit, onRoute: (String) -> Unit, findSaid: suspend (String, String?) -> List<TranscriptHit>, recent: SearchRecent, onRecent: (SearchRecent) -> Unit) {
    val settled = rememberSettled(query)
    val hits = remember(st.items, st.meetings, st.pages, st.facts, st.jobs, profile, settled) { searchAll(st, settled, profile) }
    val plain = remember(settled) { parseQuery(settled).words.joinToString(" ") }
    val said by produceState(emptyList<TranscriptHit>(), plain, profile) {
        value = emptyList()
        if (plain.isNotBlank()) value = runCatching { findSaid(plain, profile) }.getOrDefault(emptyList())
    }
    val transcripts = remember(st.meetings, said, profile, settled) { transcriptHits(st.meetings, said, profile, parseQuery(settled).people) }
    val groups = listOf(
        ScopeGroup("tasks", "Tasks and notes", hits.tasks),
        ScopeGroup("meetings", "Meetings", hits.meetings),
        ScopeGroup("transcripts", "Transcripts", transcripts),
        ScopeGroup("wiki", "Wiki", hits.wiki),
        ScopeGroup("jobs", "Jobs", hits.jobs),
    )
    // Opening a hit remembers the query and the hit (a wiki claim its page); a query with hits also after 2 s idle.
    fun note(kind: String, key: String?) = onRecent(SearchRecent(rememberQuery(recent.queries, query), key?.let { rememberOpen(recent.opened, "$kind:$it") } ?: recent.opened))
    val latest by rememberUpdatedState(recent)
    LaunchedEffect(settled, hits.total) { if (hits.total > 0) { delay(2000); onRecent(latest.copy(queries = rememberQuery(latest.queries, settled))) } }
    val open = mapOf<String, (Hit) -> Unit>(
        "tasks" to { note("task", it.row.key); onOpen(it.row) },
        "meetings" to { note("meeting", it.row.key); onMeeting(it.row) },
        "transcripts" to { note("meeting", it.row.key); onRoute(saidRoute(it.row.key, settled)) },
        "wiki" to { h -> note("wiki", if (h.row.table == "pages") h.row.key else h.row.str("page_id")?.ifEmpty { null }?.let { "${h.row.profile}:$it" }); h.route?.let(onRoute) },
        "jobs" to { h -> note("job", h.row.key); h.route?.let(onRoute) },
    )
    val opened = remember(recent.opened, st.items, st.meetings, st.pages, st.jobs, profile, query.isBlank()) { if (query.isBlank()) openedHits(recent.opened, st, profile) else emptyList() }
    var shown by remember(settled, scope) { mutableIntStateOf(SCOPE_PAGE) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SearchField(query, onQuery, "Search tasks, meetings, transcripts, wiki and jobs") }
        if (query.isBlank()) {
            item { TaskChips(query, onQuery) }
            if (recent.queries.isNotEmpty()) {
                item { SectionHeader("Recent searches") { Button("Clear", { onRecent(clearQueries(recent)) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) } }
                item { Group { recent.queries.forEachIndexed { i, q -> if (i > 0) Hairline(); ListRow(queryTitle(q), leading = { AvIcon("history", null, tint = av.fgMuted) }, lines = 1, onClick = { onQuery(q) }) } } }
            }
            if (opened.isNotEmpty()) {
                item { SectionHeader("Recently opened") { Button("Clear", { onRecent(recent.copy(opened = emptyList())) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) } }
                item { Group { opened.forEachIndexed { i, (kind, h) -> if (i > 0) Hairline(); ListRow(h.title, hitMeta(h, profile == null, ""), muted = h.done, onClick = {
                    note(kind, h.row.key)
                    when (kind) { "task" -> onOpen(h.row); "meeting" -> onMeeting(h.row); else -> h.route?.let(onRoute) }
                }) } } }
            }
            return@LazyColumn
        }
        item {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp3), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                scopeChips(groups).forEach { (k, label, n) -> Chip("$label $n", { onScope(k) }, on = scope == k) }
            }
        }
        if (filterChipsShown(scope, groups.sumOf { it.hits.size })) item { TaskChips(query, onQuery) }
        scopeHits(groups, scope, shown).forEach { (g, rows) ->
            item { SectionHeader(g.label, g.hits.size.toString()) }
            item { Group { rows.forEachIndexed { i, h -> if (i > 0) Hairline(); ListRow(bolded(h.title, plain), hitMeta(h, profile == null, plain), muted = h.done, onClick = { open.getValue(g.key)(h) }) } } }
            val left = g.hits.size - rows.size
            if (left > 0) item {
                val label = if (scope == "all") "Show all ${g.hits.size}" else "Show more ($left)"
                Button(label, { if (scope == "all") onScope(g.key) else shown += SCOPE_PAGE }, Modifier.padding(start = Tokens.listPad), variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            }
        }
        if (query.isNotBlank() && hits.total == 0 && transcripts.isEmpty()) item { EmptyState("No matches", icon = "search") }
    }
}
