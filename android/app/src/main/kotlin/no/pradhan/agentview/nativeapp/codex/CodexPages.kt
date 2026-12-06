package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.meetings.isBlock
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.MAX_GOALS
import no.pradhan.agentview.nativeapp.codex.overview.PlainRow
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.overview.goalHistory
import no.pradhan.agentview.nativeapp.codex.overview.goalProgress
import no.pradhan.agentview.nativeapp.codex.overview.goalTasks
import no.pradhan.agentview.nativeapp.codex.overview.goalsOf
import no.pradhan.agentview.nativeapp.codex.overview.moveBlock
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.overview.searchAll
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.overview.todayDone
import no.pradhan.agentview.nativeapp.codex.overview.transcriptHits
import no.pradhan.agentview.nativeapp.codex.tasks.WeekBoard
import no.pradhan.agentview.nativeapp.codex.tasks.WeekStrip
import no.pradhan.agentview.nativeapp.codex.tasks.allClearText
import no.pradhan.agentview.nativeapp.codex.tasks.allTags
import no.pradhan.agentview.nativeapp.codex.tasks.boardRows
import no.pradhan.agentview.nativeapp.codex.tasks.daySection
import no.pradhan.agentview.nativeapp.codex.tasks.doneSection
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.olderReviewSection
import no.pradhan.agentview.nativeapp.codex.tasks.overdueSection
import no.pradhan.agentview.nativeapp.codex.tasks.reviewSection
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.stripTarget
import no.pradhan.agentview.nativeapp.codex.tasks.tagTasks
import no.pradhan.agentview.nativeapp.codex.tasks.tagsRow
import no.pradhan.agentview.nativeapp.codex.tasks.taskDays
import no.pradhan.agentview.nativeapp.codex.tasks.taskSearchSection
import no.pradhan.agentview.nativeapp.codex.tasks.unassignedSection
import no.pradhan.agentview.nativeapp.codex.tasks.weekStrip
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalCardGroups
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberSettled

@Composable
internal fun TasksPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    searching: Boolean,
    query: String,
    recent: SearchRecent,
    onRecent: (SearchRecent) -> Unit,
    setQuery: (String) -> Unit,
    onOpen: (Row) -> Unit,
    onTag: (String) -> Unit,
    picked: Set<String>?,
    setPicked: (Set<String>?) -> Unit,
    onMeeting: (Row) -> Unit,
    focus: String?,
    onFocused: () -> Unit,
    onFound: (Row) -> Unit,
    board: Boolean,
    setBoard: (Boolean) -> Unit,
    onSearchAll: (String) -> Unit
) {
    val s = remember(st.items, profile, now / MINUTE_MS) { split(st.items, profile, now) }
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
    LaunchedEffect(jump) {
        jump?.let {
            scrollToKey(list, "tasks-$it")
            jump = null
        }
    }
    val meetings = remember(
        st.meetings,
        profile
    ) {
        uniqueEvents(
            st.meetings.filter { !it.deleted && it.startsAt != null && matchesProfile(profile, it) && !isBlock(it) }
        )
    }
    val cells = remember(
        s,
        meetings
    ) {
        weekStrip(
            (s.today + s.later).map { PlainRow(it.key, it.at, status = it.status, rank = it.rank) },
            meetings.map { PlainRow(it.key, it.startsAt) },
            now
        )
    }
    val showBoard = board && !searching && picked == null
    val boardRows = remember(s, meetings, showBoard) { if (showBoard) boardRows(s, meetings, now) else null }
    val tags = remember(st.items, profile) { allTags(st.items, profile).take(TAGS_SHOWN) }
    var doneOpen by rememberSaveable { mutableStateOf(false) }
    var olderOpen by rememberSaveable { mutableStateOf(false) }
    var unassignedOldOpen by rememberSaveable { mutableStateOf(false) }
    var droppedOpen by remember { mutableStateOf(false) }
    val showProfile = profile == null
    val hit = remember(st.items, profile, query) { taskSearchRows(st.items, profile, query) }
    val review = reviewSplit(s.review, now)
    val pickable = remember(s, days) { s.overdue + days.flatMap { it.rows } }
    val chosen = chosenRows(pickable, picked)
    LaunchedEffect(
        chosen.size,
        picked?.size
    ) { if (picked != null && chosen.size != picked.size) setPicked(chosen.map { it.key }.toSet()) }
    val pick = { r: Row ->
        if (searching) {
            null
        } else {
            RowPick(
                picked != null,
                picked?.contains(r.key) == true
            ) { setPicked(togglePick(picked, r.key)) }
        }
    }
    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalCardGroups provides true) {
            LazyColumn(Modifier.fillMaxSize(), state = list) {
                val searchOnly = searching && taskSearchSection(
                    query,
                    setQuery,
                    recent,
                    onRecent,
                    picked != null,
                    hit,
                    now,
                    actions,
                    onOpen,
                    onFound,
                    onSearchAll
                )
                if (searchOnly) return@LazyColumn
                if (boardRows != null) {
                    item(key = "tasks-board") {
                        WeekBoard(boardRows, now, actions, pick, onOpen, onMeeting) {
                            setBoard(false)
                            jump = it
                        }
                    }
                }
                if (!searching && boardRows == null) {
                    item(key = "tasks-strip") {
                        WeekStrip(cells, picked?.let { chosen.size }) { i ->
                            val c = cells[i]
                            if (picked != null) {
                                actions.moveToDay(
                                    chosen,
                                    c.day,
                                    if (i == 0) "Today" else dayHeading(c.day, now)
                                )
                                setPicked(null)
                            } else {
                                jump = stripTarget(days, c.day)
                            }
                        }
                    }
                }
                if (!searching) tagsRow(tags, onTag)
                if (boardRows == null) overdueSection(s.overdue, now, actions, picked != null, pick, onOpen)
                if (boardRows == null) {
                    days.firstOrNull()?.takeIf { it.rows.isNotEmpty() }?.let { d ->
                        daySection(
                            d,
                            now,
                            actions,
                            pick,
                            onOpen,
                            if (d.key == "today") todayDone(s, now) else null
                        )
                    }
                }
                reviewSection(null, review.fresh, st.meetings, now, actions, showProfile, onOpen, onMeeting)
                olderReviewSection(review.older, olderOpen, {
                    olderOpen = !olderOpen
                }, st.meetings, now, actions, showProfile, onOpen, onMeeting)
                if (boardRows == null) {
                    days.drop(
                        1
                    ).filter { it.rows.isNotEmpty() }.forEach { d -> daySection(d, now, actions, pick, onOpen) }
                }
                if (boardRows == null && tasksAllClear(s, days, review.all)) {
                    item {
                        EmptyState(allClearText(meetings, now), icon = "pass", small = false)
                    }
                }
                if (s.unassigned.isNotEmpty() || s.dropped.isNotEmpty()) {
                    item(
                        key = "tasks-unassigned"
                    ) {
                        SectionHeader(
                            "Unassigned",
                            s.unassigned.size.takeIf { it > 0 }?.toString(),
                            open = unassignedOpen,
                            onToggle = { unassignedOpen = !unassignedOpen }
                        )
                    }
                    if (unassignedOpen) {
                        unassignedSection(
                            s.unassigned,
                            s.dropped,
                            st.meetings,
                            now,
                            actions,
                            onMeeting,
                            unassignedOldOpen,
                            { unassignedOldOpen = !unassignedOldOpen },
                            droppedOpen
                        ) { droppedOpen = !droppedOpen }
                    }
                }
                doneSection(s.doneToday, doneOpen, { doneOpen = !doneOpen }, now, actions, onOpen)
                item { androidx.compose.foundation.layout.Spacer(Modifier.padding(bottom = Tokens.fab + Tokens.sp16)) }
            }
        }
        if (picked != null && !searching) {
            SelectionBar(
                chosen.size,
                { kind ->
                    actions.bulk(chosen, kind)
                    setPicked(null)
                },
                { setPicked(null) },
                Modifier.align(Alignment.BottomCenter),
                menu = chosen.singleOrNull()?.let { r ->
                    {
                            close ->
                        TaskMenu(
                            r,
                            isLateRow(r, now),
                            {
                                close()
                                setPicked(null)
                            },
                            actions
                        ) { onOpen(r) }
                    }
                },
            )
        }
    }
}

private const val TAGS_SHOWN = 12
private const val SCROLL_PAGES = 30
private const val RECENT_SAVE_MS = 2000L

// Pages down the list until the item with this key is on screen, then puts it at the top.
private suspend fun scrollToKey(list: androidx.compose.foundation.lazy.LazyListState, key: String) {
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

@Composable
internal fun TagPage(st: CodexState, tag: String, now: Long, actions: TaskActions, onOpen: (Row) -> Unit) {
    val rows = remember(st.items, tag) { tagTasks(st.items, tag) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SectionHeader("#$tag", rows.size.toString()) }
        if (rows.isEmpty()) {
            item { EmptyState("No open tasks with #$tag", icon = "checklist") }
        } else {
            item {
                Group {
                    rows.forEachIndexed { i, r ->
                        if (i > 0) Hairline()
                        TaskRowView(
                            r,
                            now,
                            actions,
                            onOpen = { onOpen(r) }
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun GoalsPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    goals: GoalActions,
    onOpen: (Row) -> Unit,
    onAddTask: (Row) -> Unit
) {
    val weeks = remember(st.items, profile, now / MINUTE_MS) { goalHistory(st.items, now, profile) }
    var renaming by remember { mutableStateOf<Row?>(null) }
    var text by rememberSaveable { mutableStateOf("") }
    var pick by rememberSaveable { mutableStateOf(WORK) }
    val target = profile ?: pick
    val full = remember(st.items, target, now / MINUTE_MS) { goalsOf(st.items, now, target).size >= MAX_GOALS }
    val add = { if (goals.add(text, target)) text = "" }
    LazyColumn(Modifier.fillMaxSize()) {
        if (!full) {
            item {
                if (profile == null) {
                    Row(
                        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                    ) {
                        Chip("Work", { pick = WORK }, on = pick == WORK, tone = ChipTone.Work)
                        Chip("Personal", { pick = PERSONAL }, on = pick == PERSONAL, tone = ChipTone.Personal)
                    }
                }
                TextField(
                    text,
                    { text = it },
                    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                    singleLine = true,
                    placeholder = "Add a goal for this week",
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { add() })
                )
            }
        }
        if (weeks.isEmpty()) {
            item {
                EmptyState(
                    "No goals yet",
                    "Set up to $MAX_GOALS goals for this week in the field above",
                    icon = "target"
                )
            }
        }
        weeks.forEach { w ->
            item { SectionHeader(w.label) }
            w.goals.forEach { g ->
                val tasks = goalTasks(st.items, g)
                val p = goalProgress(st.items, g)
                val thisWeek = w.start == weekStart(now)
                val past = w.start < weekStart(now)
                val blocked = if (thisWeek) {
                    moveBlock(
                        st.items,
                        g,
                        now
                    )
                } else if (past) reopenBlock(st.items, g, now) else null
                item {
                    Group(Modifier.padding(bottom = Tokens.sp4)) {
                        ListRow(
                            goalTitle(
                                g
                            ),
                            listOfNotNull(
                                if (profile == null) profileLabel(g.profile) else null,
                                if (p.total > 0) "${p.done}/${p.total}" else null
                            ).joinToString(" · ").ifEmpty { null },
                            trailing = {
                                MoreButton { close ->
                                    if (!past) {
                                        MenuItem("Add task", "add", {
                                            close()
                                            onAddTask(g)
                                        })
                                    }
                                    MenuItem("Rename", "edit", {
                                        close()
                                        renaming = g
                                    })
                                    if (thisWeek) {
                                        MenuItem(blocked ?: "Move to next week", "arrow-right", {
                                            close()
                                            val at = dayPlus(weekStart(now), DAYS_PER_WEEK.toLong())
                                            val old = g.at
                                            if (goals.move(
                                                    g,
                                                    at
                                                )
                                            ) {
                                                actions.undoable("Moved to next week") { goals.move(g, old) }
                                            }
                                        }, enabled = blocked == null)
                                    }
                                    if (past && !g.title.isNullOrBlank()) {
                                        MenuItem(
                                            blocked ?: "Reopen this week",
                                            "discard",
                                            {
                                                close()
                                                goals.reopen(g)
                                            },
                                            enabled = blocked == null
                                        )
                                    }
                                    MenuSeparator()
                                    MenuItem("Delete", "trash", {
                                        close()
                                        goals.remove(g)
                                    }, danger = true)
                                }
                            }
                        )
                        tasks.forEach { t ->
                            Hairline()
                            TaskRowView(t, now, actions, onOpen = { onOpen(t) })
                        }
                        if (tasks.isEmpty()) {
                            Hairline()
                            EmptyState(
                                "No tasks yet",
                                "Tasks linked to this goal show here",
                                icon = "target",
                                action = if (past) {
                                    null
                                } else {
                                    (
                                        {
                                            Button(
                                                "Add task",
                                                { onAddTask(g) },
                                                variant = ButtonVariant.Tinted,
                                                size = ButtonSize.Sm,
                                                icon = "add"
                                            )
                                        }
                                        )
                                }
                            )
                        }
                    }
                }
            }
        }
    }
    renaming?.let { g ->
        TextDialog(
            "Rename goal",
            g.title ?: "",
            "Save",
            { goals.rename(g, it) },
            { renaming = null },
            maxLength = 120
        )
    }
}

// Profile only under Show All, then the task state (Overdue in the error colour), then the snippet (web Search.tsx
// hitMeta).
@Composable
private fun hitMeta(h: Hit, all: Boolean, mark: String) = buildAnnotatedString {
    hitParts(h, all).forEachIndexed { i, p ->
        if (i > 0) append(" · ")
        if (p == "Overdue" && p == h.state) {
            withStyle(
                SpanStyle(color = av.err)
            ) { append(p) }
        } else if (p == h.snippet) append(bolded(p, mark)) else append(p)
    }
}

// A recent query with its filter tokens (is:, due:, @, #) in the accent colour (web .sr-tok).
@Composable
internal fun queryTitle(q: String) = buildAnnotatedString {
    Regex(
        """\s+|\S+"""
    ).findAll(
        q
    ).forEach { m ->
        if (Regex(
                """^(is:|due:|@|#)\S""",
                RegexOption.IGNORE_CASE
            ).containsMatchIn(m.value)
        ) {
            withStyle(SpanStyle(color = av.accent)) { append(m.value) }
        } else {
            append(m.value)
        }
    }
}

// web TaskChips: the filter chips, on when the token is in the query; a tap adds or removes it.
@Composable
internal fun TaskChips(query: String, onChange: (String) -> Unit) {
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp3),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
    ) {
        TASK_CHIPS.forEach { (token, label) ->
            Chip(
                label,
                { onChange(toggleToken(query, token)) },
                on = hasToken(query, token)
            )
        }
    }
}

@Composable
internal fun SearchPage(
    st: CodexState,
    profile: String?,
    query: String,
    onQuery: (String) -> Unit,
    scope: String,
    onScope: (String) -> Unit,
    onOpen: (Row) -> Unit,
    onMeeting: (Row) -> Unit,
    onRoute: (String) -> Unit,
    findSaid: suspend (String, String?) -> List<TranscriptHit>,
    recent: SearchRecent,
    onRecent: (SearchRecent) -> Unit
) {
    val settled = rememberSettled(query)
    val hits = remember(
        st.items,
        st.meetings,
        st.pages,
        st.facts,
        st.jobs,
        profile,
        settled
    ) { searchAll(st, settled, profile) }
    val plain = remember(settled) { parseQuery(settled).words.joinToString(" ") }
    val said by produceState(emptyList<TranscriptHit>(), plain, profile) {
        value = emptyList()
        if (plain.isNotBlank()) value = runCatching { findSaid(plain, profile) }.getOrDefault(emptyList())
    }
    val transcripts = remember(
        st.meetings,
        said,
        profile,
        settled
    ) { transcriptHits(st.meetings, said, profile, parseQuery(settled).people) }
    val groups = listOf(
        ScopeGroup("tasks", "Tasks and notes", hits.tasks),
        ScopeGroup("meetings", "Meetings", hits.meetings),
        ScopeGroup("transcripts", "Transcripts", transcripts),
        ScopeGroup("wiki", "Wiki", hits.wiki),
        ScopeGroup("jobs", "Jobs", hits.jobs),
    )

    // Opening a hit remembers the query and the hit (a wiki claim its page); a query with hits also after 2 s idle.
    fun note(kind: String, key: String?) = onRecent(
        SearchRecent(
            rememberQuery(recent.queries, query),
            key?.let { rememberOpen(recent.opened, "$kind:$it") } ?: recent.opened
        )
    )
    val latest by rememberUpdatedState(recent)
    LaunchedEffect(
        settled,
        hits.total
    ) {
        if (hits.total > 0) {
            delay(RECENT_SAVE_MS)
            onRecent(latest.copy(queries = rememberQuery(latest.queries, settled)))
        }
    }
    val open = mapOf<String, (Hit) -> Unit>(
        "tasks" to {
            note("task", it.row.key)
            onOpen(it.row)
        },
        "meetings" to {
            note("meeting", it.row.key)
            onMeeting(it.row)
        },
        "transcripts" to {
            note("meeting", it.row.key)
            onRoute(saidRoute(it.row.key, settled))
        },
        "wiki" to { h ->
            note(
                "wiki",
                if (h.row.table == "pages") {
                    h.row.key
                } else {
                    h.row.str("page_id")?.ifEmpty {
                        null
                    }?.let { "${h.row.profile}:$it" }
                }
            )
            h.route?.let(onRoute)
        },
        "jobs" to { h ->
            note("job", h.row.key)
            h.route?.let(onRoute)
        },
    )
    val opened = remember(
        recent.opened,
        st.items,
        st.meetings,
        st.pages,
        st.jobs,
        profile,
        query.isBlank()
    ) { if (query.isBlank()) openedHits(recent.opened, st, profile) else emptyList() }
    var shown by remember(settled, scope) { mutableIntStateOf(SCOPE_PAGE) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SearchField(query, onQuery, "Search tasks, meetings, transcripts, wiki and jobs") }
        if (query.isBlank()) {
            item { TaskChips(query, onQuery) }
            if (recent.queries.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Recent searches"
                    ) {
                        Button(
                            "Clear",
                            { onRecent(clearQueries(recent)) },
                            variant = ButtonVariant.Plain,
                            size = ButtonSize.Sm
                        )
                    }
                }
                item {
                    Group {
                        recent.queries.forEachIndexed { i, q ->
                            if (i > 0) Hairline()
                            ListRow(
                                queryTitle(q),
                                leading = { AvIcon("history", null, tint = av.fgMuted) },
                                lines = 1,
                                onClick = { onQuery(q) }
                            )
                        }
                    }
                }
            }
            if (opened.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Recently opened"
                    ) {
                        Button(
                            "Clear",
                            { onRecent(recent.copy(opened = emptyList())) },
                            variant = ButtonVariant.Plain,
                            size = ButtonSize.Sm
                        )
                    }
                }
                item {
                    Group {
                        opened.forEachIndexed { i, (kind, h) ->
                            if (i > 0) Hairline()
                            ListRow(
                                h.title,
                                hitMeta(
                                    h,
                                    profile == null,
                                    ""
                                ),
                                muted = h.done,
                                onClick = {
                                    note(kind, h.row.key)
                                    when (kind) { "task" -> onOpen(
                                        h.row
                                    )
                                        "meeting" -> onMeeting(h.row)
                                        else -> h.route?.let(onRoute) }
                                }
                            )
                        }
                    }
                }
            }
            return@LazyColumn
        }
        item {
            Row(
                Modifier.horizontalScroll(
                    rememberScrollState()
                ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp3),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                scopeChips(groups).forEach { (k, label, n) -> Chip("$label $n", { onScope(k) }, on = scope == k) }
            }
        }
        if (filterChipsShown(scope, groups.sumOf { it.hits.size })) item { TaskChips(query, onQuery) }
        scopeHits(groups, scope, shown).forEach { (g, rows) ->
            item { SectionHeader(g.label, g.hits.size.toString()) }
            item {
                Group {
                    rows.forEachIndexed { i, h ->
                        if (i > 0) Hairline()
                        ListRow(
                            bolded(h.title, plain),
                            hitMeta(h, profile == null, plain),
                            muted = h.done,
                            onClick = { open.getValue(g.key)(h) }
                        )
                    }
                }
            }
            val left = g.hits.size - rows.size
            if (left > 0) {
                item {
                    if (scope == "all") {
                        ShowAll(g.hits.size, { onScope(g.key) })
                    } else {
                        Button(
                            "Show more ($left)",
                            { shown += SCOPE_PAGE },
                            Modifier.padding(start = Tokens.listPad),
                            variant = ButtonVariant.Plain,
                            size = ButtonSize.Sm
                        )
                    }
                }
            }
        }
        if (query.isNotBlank() && hits.total == 0 && transcripts.isEmpty()) {
            item {
                EmptyState(
                    "No matches",
                    icon = "search"
                )
            }
        }
    }
}
