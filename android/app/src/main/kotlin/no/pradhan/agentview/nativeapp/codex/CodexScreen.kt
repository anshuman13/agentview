package no.pradhan.agentview.nativeapp.codex

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.ExtraContent
import no.pradhan.agentview.nativeapp.app.ExtraMenu
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.searchRecent
import no.pradhan.agentview.nativeapp.app.hub.setCodexFilter
import no.pradhan.agentview.nativeapp.app.hub.setSearchRecent
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.app.popRoute
import no.pradhan.agentview.nativeapp.app.pushRoute
import no.pradhan.agentview.nativeapp.app.routeTitle
import no.pradhan.agentview.nativeapp.app.routesOf
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.codex.CodexPage.Board
import no.pradhan.agentview.nativeapp.codex.CodexPage.Extra
import no.pradhan.agentview.nativeapp.codex.CodexPage.Overview
import no.pradhan.agentview.nativeapp.codex.CodexPage.Search
import no.pradhan.agentview.nativeapp.codex.CodexPage.Tag
import no.pradhan.agentview.nativeapp.codex.CodexPage.Tasks
import no.pradhan.agentview.nativeapp.codex.board.BoardActions
import no.pradhan.agentview.nativeapp.codex.board.BoardApi
import no.pradhan.agentview.nativeapp.codex.board.BoardData
import no.pradhan.agentview.nativeapp.codex.board.BoardPage
import no.pradhan.agentview.nativeapp.codex.board.boardCards
import no.pradhan.agentview.nativeapp.codex.board.rememberCardInfo
import no.pradhan.agentview.nativeapp.codex.meetings.meetings
import no.pradhan.agentview.nativeapp.codex.overview.AskBar
import no.pradhan.agentview.nativeapp.codex.overview.OverviewPage
import no.pradhan.agentview.nativeapp.codex.overview.StatusLine
import no.pradhan.agentview.nativeapp.codex.overview.TASKS_SEEN
import no.pradhan.agentview.nativeapp.codex.sheets.AddSheet
import no.pradhan.agentview.nativeapp.codex.sheets.EditorSheet
import no.pradhan.agentview.nativeapp.codex.sheets.NeedsSheet
import no.pradhan.agentview.nativeapp.codex.tasks.meetingTitles
import no.pradhan.agentview.nativeapp.codex.tasks.setTasksBoard
import no.pradhan.agentview.nativeapp.codex.tasks.setTasksWeek
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.tasksBoard
import no.pradhan.agentview.nativeapp.codex.tasks.tasksWeek
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Fab
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.SNACK_MS
import no.pradhan.agentview.nativeapp.ui.SideDrawer
import no.pradhan.agentview.nativeapp.ui.SnackHost
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.areaHue
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.currentContentColor
import no.pradhan.agentview.nativeapp.ui.openWithMotion
import no.pradhan.agentview.nativeapp.ui.rememberShowSnack
import no.pradhan.agentview.nativeapp.ui.rememberSideDrawer
import no.pradhan.agentview.nativeapp.ui.select

private const val SYNC_EVERY_MS = 30_000L

private fun greeting(now: Long) = when (
    hourOf(
        now
    )
) { in 0..4 -> "Good night"
    in 5..11 -> "Good morning"
    in 12..16 -> "Good afternoon"
    else -> "Good evening" }

// Overview has none: its Ask bar adds tasks, and a + there covered a row's menu.
private fun fabShown(page: CodexPage) = page == Tasks || page is Tag

private class CodexNav(private val pageS: MutableState<CodexPage>, private val routeS: MutableState<String>, private val editS: MutableState<String?>, private val addingS: MutableState<Boolean>, private val needsS: MutableState<Boolean>, private val chipS: MutableState<String>, private val decisionsS: MutableState<Boolean>, private val searchingS: MutableState<Boolean>, private val queryS: MutableState<String>, private val pickS: MutableState<Set<String>?>, private val kv: KeyValue, private val boardS: MutableState<Boolean>) {
    var page by pageS
    var routeText by routeS
    var editKey by editS
    var adding by addingS
    var needsOpen by needsS
    var decisions by decisionsS
    var searching by searchingS
    var query by queryS
    var picked by pickS
    val board get() = boardS.value

    // The Board page's Display sheet, opened from the header.
    var boardDisplay by mutableStateOf(false)

    // Home's Plan your day, started from the header More menu.
    var planning by mutableStateOf(false)
    val route get() = routesOf(routeText).lastOrNull()
    val extra get() = route ?: (page as? Extra)?.root
    val sub get() = route != null || page is Tag
    val chips get() = chipS.value.split(',').filter { it.isNotEmpty() }.toSet()

    fun push(r: String) { routeText = pushRoute(routeText, r) }
    fun pop() { routeText = popRoute(routeText) }
    fun go(p: CodexPage) {
        routeText = ""
        page = p
    }
    fun toggleChip(c: String) { chipS.value = (if (c in chips) chips - c else chips + c).joinToString(",") }
    fun openRow(r: Row) { editKey = r.key }
    fun setBoard(on: Boolean) {
        boardS.value = on
        setTasksBoard(kv, on)
    }

    // The Tasks week strip, off until Week is picked in the More menu.
    var week by mutableStateOf(tasksWeek(kv))
        private set
    fun toggleWeek() {
        week = !week
        setTasksWeek(kv, week)
    }
    fun back() {
        if (picked != null) {
            picked = null
        } else if (route != null) {
            pop()
        } else if (searching && page == Tasks) {
            searching = false
            query = ""
        } else {
            page = if (page is Tag) Tasks else Overview
        }
    }
}

@Composable
private fun rememberCodexNav(kv: KeyValue) = CodexNav(
    rememberSaveable(stateSaver = CodexPageSaver) { mutableStateOf(Overview) },
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    remember { mutableStateOf<Set<String>?>(null) },
    kv,
    remember { mutableStateOf(tasksBoard(kv)) },
)

@Composable
private fun rememberCodexNow(hub: Hub, st: CodexState): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(st.items, st.meetings, now / MINUTE_MS) {
        if (!hub.readOnly) {
            withContext(
                Dispatchers.Default
            ) { endedPoints(st.items, st.meetings, now) }.forEach { hub.codex.update(it, mapOf("status" to RAISED)) }
        }
    }
    val origin by hub.origin.collectAsStateWithLifecycle()
    WhileStarted(origin) {
        while (true) {
            now = System.currentTimeMillis()
            hub.codex.sync()
            delay(SYNC_EVERY_MS)
        }
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(MINUTE_MS)
            now = System.currentTimeMillis()
        }
    }
    LaunchedEffect(st) { now = System.currentTimeMillis() }
    return now
}

// The Codex tab (web/src/hub): Overview and Tasks of the work profile, the personal profile or both, with the Board,
// Search and tag pages.
@Composable
fun CodexScreen(hub: Hub) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val filterKey by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filterKey.takeIf { it != "all" }
    val nav = rememberCodexNav(remember(hub) { PrefsKeyValue(hub.prefs) })
    val addRequest by hub.shell.addTask.collectAsStateWithLifecycle()
    LaunchedEffect(addRequest) {
        if (addRequest) {
            nav.adding = true
            hub.shell.addTask.value = false
        }
    }
    val routeRequest by hub.shell.codexRoute.collectAsStateWithLifecycle()
    LaunchedEffect(
        routeRequest
    ) {
        routeRequest?.let {
            nav.go(Extra("wiki"))
            nav.push(it)
            hub.shell.codexRoute.value = null
        }
    }
    var refreshing by remember { mutableStateOf(false) }
    val now = rememberCodexNow(hub, st)
    val snack = remember { ToastState() }
    val scope = rememberCoroutineScope()
    val say = remember(hub) { { text: String, undo: (() -> Unit)? -> hub.notify(text, undo) } }
    val actions = remember(hub) { TaskActions(hub.codex, say) }
    val ops =
        remember(
            hub
        ) {
            CodexOps(
                PointActions(hub.codex, say),
                ReviewOps(hub.codex, say),
                ReplyOps(hub.api, hub.writes, hub.codex, say)
            )
        }
    val editing = nav.editKey?.let { k -> st.items.firstOrNull { it.key == k && !it.deleted } }
    LaunchedEffect(editing, nav.editKey) { if (nav.editKey != null && editing == null && st.loaded) nav.editKey = null }
    LaunchedEffect(
        nav.page,
        nav.route,
        nav.searching,
        filterKey
    ) {
        nav.picked = null
        if (nav.page != Extra("meetings")) nav.decisions = false
    }
    BackHandler(enabled = nav.picked != null || nav.sub || nav.searching || nav.page != Overview) { nav.back() }
    val drawerState = rememberSideDrawer()
    // Back, a row pick and the scrim tap all close through DrawerState.close(), which DrawerMotion makes the token
    // tween.
    BackHandler(enabled = drawerState.isOpen) { scope.launch { drawerState.close() } }
    val refresh = {
        scope.launch {
            refreshing = true
            hub.codex.sync()
            refreshing = false
        }
        Unit
    }
    val go = { p: CodexPage ->
        if (p != nav.page) {
            hub.track(
                "list:${p.key}"
            )
        }
        nav.go(p)
        scope.launch { drawerState.close() }
        Unit
    }

    val titles = remember(st.meetings) { meetingTitles(st.meetings) }
    CompositionLocalProvider(LocalMeetingTitles provides titles) {
        SideDrawer(drawerState, { ListsDrawer(nav.page, go) }, Modifier.clipToBounds()) {
            Box(Modifier.fillMaxSize().background(av.bg)) {
                Column(Modifier.align(Alignment.TopCenter).widthIn(max = Tokens.pageMax).fillMaxSize()) {
                    CodexHeader(hub, st, nav, profile, filterKey, now) { scope.launch { drawerState.openWithMotion() } }
                    if (st.reconnecting) {
                        Group { ListRow("Reconnecting to the hub…", syncedAt(st.lastSync, now), muted = true) }
                    } else {
                        st.error?.let { error ->
                            Group {
                                ListRow(
                                    error,
                                    syncedAt(st.lastSync, now),
                                    trailing = { Button("Retry", { refresh() }, size = ButtonSize.Sm) }
                                )
                            }
                        }
                    }
                    PullToRefresh(
                        refreshing,
                        { refresh() },
                        Modifier.weight(1f)
                    ) { CodexBody(hub, st, nav, profile, now, actions, ops) }
                    if (nav.page == Overview && nav.route == null && st.loaded) AskBar(hub, st, profile)
                }
                if (nav.route == null && nav.picked == null && fabShown(nav.page)) {
                    Fab(
                        "add",
                        "Add task",
                        { nav.adding = true },
                        Modifier.align(Alignment.BottomEnd).padding(end = Tokens.sp8, bottom = Tokens.sp8),
                    )
                }
                SnackHost(snack, Modifier.align(Alignment.BottomCenter))
            }
        }
        CodexSheetsHost(hub, st, nav, profile, now, actions, ops, editing, snack)
    }
}

@Composable
private fun CodexHeader(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    filterKey: String,
    now: Long,
    onMenu: () -> Unit
) {
    val page = nav.page
    val extra = nav.extra
    CodexTopBar(
        title = when {
            extra != null -> routeTitle(extra, st)
            page == Overview -> greeting(now)
            page is Tag -> "#" + page.name
            else -> DRAWER_ROWS.firstOrNull { it.first == page }?.second.orEmpty()
        },
        back = if (nav.sub) nav::back else null,
        onMenu = if (nav.sub) null else onMenu,
        profileLabel = filterKey.takeIf { it != "all" && !nav.sub }?.let { profileLabel(it) },
        onSearch = when {
            nav.route == null && page == Tasks -> { { nav.searching = true } }
            nav.route == null && page == Overview -> { { nav.go(Search) } }
            else -> null
        },
        onDisplay = if (nav.route == null && page == Board) { { nav.boardDisplay = true } } else null,
        menu = withShow(hub, filterKey, nav.route == null && !nav.sub && page != Search && !nav.searching) {
            pageMenu(hub, nav, profile, now)
        },
        greeting = extra == null && page == Overview,
        area = page.key.takeIf { nav.route == null },
    )
}

// The page's own More items, then the Show filter as one item that moves to the next of All, Work, Personal.
private fun withShow(
    hub: Hub,
    filterKey: String,
    root: Boolean,
    own: () -> (@Composable (() -> Unit) -> Unit)?
): (@Composable (() -> Unit) -> Unit)? {
    val items = own()
    if (!root) return items
    return { close ->
        items?.invoke(close)
        val next = SHOW_FILTERS[(SHOW_FILTERS.indexOf(filterKey) + 1) % SHOW_FILTERS.size]
        MenuItem("Show: ${if (filterKey == "all") "All" else profileLabel(filterKey)}", "filter", {
            close()
            hub.setCodexFilter(next)
        })
    }
}

private val SHOW_FILTERS = listOf("all", WORK, PERSONAL)

private fun pageMenu(hub: Hub, nav: CodexNav, profile: String?, now: Long): (@Composable (() -> Unit) -> Unit)? {
    val page = nav.page
    return if (nav.route == null && page is Extra && page.root == "meetings") {
        { close ->
            val toggle = { nav.decisions = !nav.decisions }
            ExtraMenu(page.key, hub, profile, now, nav.decisions, toggle, nav::push, close)
        }
    } else if (nav.route == null && page == Overview) {
        { close ->
            MenuItem("Plan your day", "calendar", {
                close()
                nav.planning = true
            })
        }
    } else if (nav.route == null && page == Tasks && !nav.searching) {
        { close ->
            if (nav.board) {
                MenuItem("List view", "list-unordered", {
                    close()
                    nav.setBoard(false)
                })
            } else {
                MenuItem("Board view", "project", {
                    close()
                    nav.setBoard(true)
                })
            }
            if (!nav.board) {
                MenuItem("Week", "calendar", {
                    close()
                    nav.toggleWeek()
                }, checked = nav.week)
            }
        }
    } else {
        null
    }
}

private val DRAWER_ROWS = listOf(
    Triple(Search, "Search", "search"),
    Triple(Overview, "Home", "home"),
    Triple(Tasks, "Tasks", "checklist"),
    Triple(Extra("meetings"), "Meetings", "record"),
    Triple(Extra("wiki"), "Library", "book"),
    Triple(Extra("jobs"), "Routines", "history"),
    Triple(Board, "Board", "project"),
)

@Composable
private fun ListsDrawer(page: CodexPage, go: (CodexPage) -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(vertical = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp1)
    ) {
        Text(
            "Codex",
            style = Type.title,
            color = av.fg,
            modifier = Modifier.padding(horizontal = Tokens.sp4 + Tokens.listPad, vertical = Tokens.sp4)
        )
        DRAWER_ROWS.filter { it.first != Search }.forEach { (id, label, icon) ->
            if (id == Board) {
                Text(
                    "Planning",
                    style = Type.label,
                    color = av.fgMuted,
                    modifier = Modifier.padding(
                        start = Tokens.sp4 + Tokens.listPad,
                        top = Tokens.sp8,
                        bottom = Tokens.sp2
                    )
                )
            }
            ListRow(
                if (page == id) AnnotatedString(label, SpanStyle(fontWeight = FontWeight.Medium)) else label,
                leading = { AvIcon(icon, tint = areaHue(id.key, av) ?: currentContentColor) },
                // The icon box is as wide as the glyph, so icon, title and Planning all start 24dp in.
                leadMin = Tokens.icon,
                selected = page == id,
                compact = true,
                modifier = Modifier.padding(horizontal = Tokens.sp4).clip(RoundedCornerShape(Tokens.radius)),
                onClick = { go(id) },
            )
        }
    }
}

@Composable
private fun CodexBody(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    now: Long,
    actions: TaskActions,
    ops: CodexOps
) {
    val page = nav.page
    val extra = nav.extra
    val meeting = { r: Row -> nav.push("meeting:${r.key}") }
    val openNeeds = {
        hub.track("sheet:needsYou")
        nav.needsOpen = true
    }
    var searchQuery by rememberSaveable { mutableStateOf("") }
    var searchScope by rememberSaveable { mutableStateOf("all") }
    var searchRecent by remember { mutableStateOf(hub.searchRecent()) }
    val setRecent = { r: SearchRecent ->
        searchRecent = r
        hub.setSearchRecent(r)
    }
    val pages = rememberSaveableStateHolder()
    var tasksAt by remember { mutableStateOf<String?>(null) }
    val kept = remember { mutableSetOf<String>() }
    val live = routesOf(nav.routeText) + page.key
    (kept - live.toSet()).forEach {
        pages.removeState(it)
        kept.remove(it)
    }
    extra?.let { kept += it }
    // Opening Tasks marks the thread tasks seen, so the status line stops counting them as new.
    LaunchedEffect(page) {
        if (page == Tasks) hub.prefs.edit().putLong(TASKS_SEEN, System.currentTimeMillis()).apply()
    }
    when {
        !st.loaded -> Loading("Loading Codex…")
        extra == "search" -> SearchPage(st, profile, searchQuery, {
            searchQuery = it
            if (it.isBlank()) searchScope = "all"
        }, searchScope, {
            searchScope = it
        }, nav::openRow, meeting, nav::push, hub.meetings::searchTranscripts, searchRecent, setRecent)
        extra != null -> pages.SaveableStateProvider(
            extra
        ) {
            ExtraContent(
                extra,
                hub,
                st,
                profile,
                now,
                actions,
                ops,
                nav.chips,
                nav.decisions,
                nav::toggleChip,
                nav::push,
                nav::pop,
                {
                    nav.pop()
                    openNeeds()
                },
                nav::openRow
            )
        }
        page == Overview -> Column(Modifier.fillMaxSize()) {
            StatusLine(hub, st, now, { nav.go(Tasks) }, nav::push)
            OverviewPage(
                hub,
                st,
                profile,
                now,
                actions,
                nav.planning,
                { nav.planning = false },
                nav::openRow,
                {
                    tasksAt = it
                    nav.page = Tasks
                },
                meeting
            )
        }
        page == Tasks -> TasksPage(st, profile, now, actions, nav.searching, nav.query, searchRecent, setRecent, {
            nav.query = it
        }, nav::openRow, {
            nav.page = Tag(it)
        }, nav.picked, { nav.picked = it }, meeting, tasksAt, { tasksAt = null }, {
            setRecent(
                foundTask(searchRecent, nav.query, it.key)
            )
        }, nav.board, nav.week, nav::setBoard) {
            searchQuery = it
            searchScope = "all"
            nav.push("search")
        }
        page == Search -> SearchPage(st, profile, searchQuery, {
            searchQuery = it
            if (it.isBlank()) searchScope = "all"
        }, searchScope, {
            searchScope = it
        }, nav::openRow, meeting, nav::push, hub.meetings::searchTranscripts, searchRecent, setRecent)
        else -> BoardOrTag(hub, st, nav, profile, now, actions)
    }
}

// The Board page, or a tag page: the pages that are neither a list nor an extra route.
@Composable
private fun BoardOrTag(hub: Hub, st: CodexState, nav: CodexNav, profile: String?, now: Long, actions: TaskActions) {
    val page = nav.page
    if (page != Board) return TagPage(st, (page as? Tag)?.name.orEmpty(), now, actions, nav::openRow)
    val act = remember(hub) { BoardActions(hub.codex, { text, undo -> hub.notify(text, undo) }) }
    val cards = remember(st.items, profile) { boardCards(st.items, profile) }
    val info = rememberCardInfo(cards, remember(hub) { BoardApi(hub.api) })
    BoardPage(BoardData(st.items, st.briefs, profile, now, hub.readOnly, info), act, nav.boardDisplay) {
        nav.boardDisplay = it
    }
}

@Composable
private fun CodexSheetsHost(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    now: Long,
    actions: TaskActions,
    ops: CodexOps,
    editing: Row?,
    snack: ToastState
) {
    val scope = rememberCoroutineScope()
    val show = rememberShowSnack(snack)
    var chatText by remember { mutableStateOf<((String?) -> String)?>(null) }
    val askAbout: (Row) -> Unit = { r -> hub.askCodex(askIn(st, "Help me with this item.", r.profile, r), r.profile) }
    editing?.let { row ->
        val from = st.meetings.firstOrNull { it.profile == row.profile && it.id == row.meetingId }
        val people = if (row.status == "open") {
            remember(
                st.meetings,
                row.key,
                now / MINUTE_MS
            ) { recentPeople(st.meetings, row.profile, from, now) }
        } else {
            emptyList()
        }
        EditorSheet(hub, row, st.items, st.meetings, now, actions, people, from, {
            nav.push(
                "meeting:${it.key}"
            )
        }, { p, t ->
            ops.points.raise(
                t,
                p,
                row.profile
            )
        }, askAbout, { chatText = it }, { id ->
            scope.launch {
                if (hub.openSaved(
                        id
                    )
                ) {
                    nav.editKey = null
                }
            }
        }, onSend = if (hub.readOnly) null else { text -> ops.replies.send(row, text, text != row.draft) }) {
            nav.editKey = null
        }
    }
    chatText?.let { text ->
        val live by hub.store.state.select { it.live }
        val sessionCwd by hub.store.state.select { it.session?.cwd }
        val ws by hub.workspace.collectAsStateWithLifecycle()
        LaunchedEffect(Unit) { hub.refreshWorkspace() }
        val (here, choices) = newChatChoices(groupByRepo(live, ws), ws, sessionCwd)
        NewChatSheet(hub, null, choices, onDismiss = { chatText = null }, initial = here, text = text)
    }
    if (nav.adding) {
        AddSheet(hub, profile, now, {
            nav.adding = false
        }) { added ->
            scope.launch { show("Task · $added", null, SNACK_MS) }
        }
    }
    if (nav.needsOpen) {
        val view by hub.needed.collectAsStateWithLifecycle()
        NeedsSheet(
            view.list, view.queue,
            ignoredToday(
                st.briefs,
                profile,
                now
            ),
            now, actions, ops.replies, hub, {
                nav.needsOpen = false
                nav.editKey = it.key
            }, askAbout, {
                nav.needsOpen = false
                nav.push(
                    "review"
                )
            }, {
                nav.needsOpen = false
                nav.push(
                    "person:$it"
                )
            }, {
                nav.needsOpen = false
                nav.push(
                    "meeting:${it.key}"
                )
            }, {
                nav.needsOpen = false
                nav.push("job:${it.key}")
            }
        ) { nav.needsOpen = false }
    }
}

@Composable
private fun CodexTopBar(
    title: String,
    back: (() -> Unit)?,
    onMenu: (() -> Unit)?,
    profileLabel: String?,
    onSearch: (() -> Unit)?,
    onDisplay: (() -> Unit)?,
    menu: (@Composable (() -> Unit) -> Unit)?,
    greeting: Boolean = false,
    area: String? = null
) {
    val icon = area?.let { a -> DRAWER_ROWS.firstOrNull { it.first.key == a }?.third }
    PageHeader(
        title,
        back,
        greeting = greeting,
        onMenu = onMenu,
        trailing = profileLabel,
        icon = icon,
        hue = area?.let { areaHue(it, av) }
    ) {
        if (onSearch != null) IconBtn("search", if (area == Tasks.key) "Search tasks" else "Search", onSearch)
        if (onDisplay != null) IconBtn("settings", "Display", onDisplay)
        if (menu != null) MoreButton { close -> menu(close) }
    }
}
