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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.ExtraContent
import no.pradhan.agentview.nativeapp.app.LibraryMenu
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.searchRecent
import no.pradhan.agentview.nativeapp.app.hub.setCodexFilter
import no.pradhan.agentview.nativeapp.app.hub.setSearchRecent
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.app.isMemoryRoute
import no.pradhan.agentview.nativeapp.app.popRoute
import no.pradhan.agentview.nativeapp.app.pushRoute
import no.pradhan.agentview.nativeapp.app.routeTitle
import no.pradhan.agentview.nativeapp.app.routesOf
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.codex.CodexPage.Board
import no.pradhan.agentview.nativeapp.codex.CodexPage.Extra
import no.pradhan.agentview.nativeapp.codex.CodexPage.Overview
import no.pradhan.agentview.nativeapp.codex.CodexPage.Search
import no.pradhan.agentview.nativeapp.codex.CodexPage.Tasks
import no.pradhan.agentview.nativeapp.codex.board.BoardActions
import no.pradhan.agentview.nativeapp.codex.board.BoardApi
import no.pradhan.agentview.nativeapp.codex.board.BoardData
import no.pradhan.agentview.nativeapp.codex.board.BoardPage
import no.pradhan.agentview.nativeapp.codex.board.boardCards
import no.pradhan.agentview.nativeapp.codex.board.rememberCardInfo
import no.pradhan.agentview.nativeapp.codex.meetings.MEETING_SEARCH
import no.pradhan.agentview.nativeapp.codex.meetings.meetings
import no.pradhan.agentview.nativeapp.codex.meetings.newNotes
import no.pradhan.agentview.nativeapp.codex.overview.AskBar
import no.pradhan.agentview.nativeapp.codex.overview.GO_PEOPLE
import no.pradhan.agentview.nativeapp.codex.overview.GO_THROUGH
import no.pradhan.agentview.nativeapp.codex.overview.GoThroughPage
import no.pradhan.agentview.nativeapp.codex.overview.HomeLinks
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.OverviewPage
import no.pradhan.agentview.nativeapp.codex.overview.StatusSheet
import no.pradhan.agentview.nativeapp.codex.overview.homeTitle
import no.pradhan.agentview.nativeapp.codex.overview.peopleNeeds
import no.pradhan.agentview.nativeapp.codex.sheets.AddSheet
import no.pradhan.agentview.nativeapp.codex.sheets.EditorSheet
import no.pradhan.agentview.nativeapp.codex.tasks.TaskLinks
import no.pradhan.agentview.nativeapp.codex.tasks.TaskPicks
import no.pradhan.agentview.nativeapp.codex.tasks.TaskSearch
import no.pradhan.agentview.nativeapp.codex.tasks.TasksPage
import no.pradhan.agentview.nativeapp.codex.tasks.meetingTitles
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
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
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.openWithMotion
import no.pradhan.agentview.nativeapp.ui.rememberShowSnack
import no.pradhan.agentview.nativeapp.ui.rememberSideDrawer
import no.pradhan.agentview.nativeapp.ui.select

private const val SYNC_EVERY_MS = 30_000L

private class CodexNav(private val pageS: MutableState<CodexPage>, private val routeS: MutableState<String>, private val editS: MutableState<String?>, private val addingS: MutableState<Boolean>, private val chipS: MutableState<String>, private val searchingS: MutableState<Boolean>, private val queryS: MutableState<String>, private val pickS: MutableState<Set<String>?>) {
    var onMemory: (String) -> Unit = {}

    // The page of the tab itself, what shows another page, and what syncs.
    var root: CodexPage = Overview
    var onPage: (CodexPage) -> Unit = ::go
    var onRefresh: () -> Unit = {}

    var page by pageS
    var routeText by routeS
    var editKey by editS
    var adding by addingS
    var searching by searchingS
    var query by queryS
    var picked by pickS

    // The Board page's Display sheet, opened from the header.
    var boardDisplay by mutableStateOf(false)

    val route get() = routesOf(routeText).lastOrNull()
    val extra get() = route ?: (page as? Extra)?.root
    val sub get() = route != null
    val chips get() = chipS.value.split(',').filter { it.isNotEmpty() }.toSet()

    // The box is under Home and under Tasks, not while you search or pick there.
    val askShown get() = route == null && (page == Overview || (page == Tasks && !searching && picked == null))

    fun push(r: String) {
        if (isMemoryRoute(r)) onMemory(r) else routeText = pushRoute(routeText, r)
    }
    fun pop() { routeText = popRoute(routeText) }
    fun go(p: CodexPage) {
        routeText = ""
        page = p
    }
    fun toggleChip(c: String) { chipS.value = (if (c in chips) chips - c else chips + c).joinToString(",") }
    fun openRow(r: Row) { editKey = r.key }
    fun back() {
        if (picked != null) {
            picked = null
        } else if (route != null) {
            pop()
        } else if (searching && page == Tasks) {
            searching = false
            query = ""
        } else {
            page = root
        }
    }
    fun top() {
        picked = null
        searching = false
        query = ""
        go(root)
    }
}

@Composable
private fun rememberCodexNav(root: CodexPage, onMemory: (String) -> Unit) = CodexNav(
    rememberSaveable(stateSaver = CodexPageSaver) { mutableStateOf(root) },
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    remember { mutableStateOf<Set<String>?>(null) },
).also {
    it.onMemory = onMemory
    it.root = root
}

@Composable
private fun rememberCodexNow(hub: Hub, st: CodexState): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val origin by hub.origin.collectAsStateWithLifecycle()
    WhileStarted(origin) {
        while (true) {
            now = System.currentTimeMillis()
            hub.codex.sync()
            delay(SYNC_EVERY_MS)
        }
    }
    WhileStarted {
        while (true) {
            delay(MINUTE_MS)
            now = System.currentTimeMillis()
        }
    }
    LaunchedEffect(st) { now = System.currentTimeMillis() }
    return now
}

// What a link, a shortcut or a tap on the shown tab asks of its screen.
@Composable
private fun ShellRequests(hub: Hub, nav: CodexNav, tab: Tab) {
    val addRequest by hub.shell.addTask.collectAsStateWithLifecycle()
    LaunchedEffect(addRequest) {
        if (addRequest && tab == Tab.Codex) {
            nav.adding = true
            hub.shell.addTask.value = false
        }
    }
    val routeRequest by hub.shell.codexRoute.collectAsStateWithLifecycle()
    LaunchedEffect(
        routeRequest
    ) {
        routeRequest?.takeIf { tab == Tab.Codex }?.let {
            nav.go(Extra("wiki"))
            nav.push(it)
            hub.shell.codexRoute.value = null
        }
    }
    val topRequest by hub.shell.tabTop.collectAsStateWithLifecycle()
    LaunchedEffect(topRequest) {
        if (topRequest == tab) {
            nav.top()
            hub.shell.tabTop.value = null
        }
    }
}

// One of the tabs Mordin, Tasks and Meetings, of the work profile, the personal profile or both. The other pages open
// over the tab they were opened from. Links to a page and Add task come to the Mordin tab.
@Composable
fun CodexScreen(hub: Hub, tab: Tab, onTab: (Tab) -> Unit) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val filterKey by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filterKey.takeIf { it != "all" }
    val root = rootOf(tab)
    val nav = rememberCodexNav(root) { hub.link.value = DeepLink(codexRoute = it) }
    ShellRequests(hub, nav, tab)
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
                PinActions(hub.codex, say),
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
    }
    BackHandler(enabled = nav.picked != null || nav.sub || nav.searching || nav.page != root) { nav.back() }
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
        val other = tabOf(p)?.takeIf { it != tab }
        if (other == null) {
            nav.go(p)
        } else {
            hub.shell.tabTop.value = other
            onTab(other)
        }
        scope.launch { drawerState.close() }
        Unit
    }

    nav.onPage = go
    nav.onRefresh = refresh

    val titles = remember(st.meetings) { meetingTitles(st.meetings) }
    CompositionLocalProvider(LocalMeetingTitles provides titles) {
        val status = {
            hub.shell.status.value = true
            scope.launch { drawerState.close() }
            Unit
        }
        SideDrawer(drawerState, { ListsDrawer(nav.page, go, status) }, Modifier.clipToBounds()) {
            Box(Modifier.fillMaxSize().background(av.bg)) {
                Column(Modifier.align(Alignment.TopCenter).widthIn(max = Tokens.pageMax).fillMaxSize()) {
                    if (!ownHeader(nav.route, st)) {
                        CodexHeader(hub, st, nav, profile, filterKey, now) {
                            scope.launch { drawerState.openWithMotion() }
                        }
                    }
                    if (onTasks(nav) && (!st.loaded || neverSynced(st))) {
                        // The page says so itself.
                    } else if (st.reconnecting) {
                        Group { ListRow("Reconnecting to Mordin…", syncedAt(st.lastSync, now), muted = true) }
                    } else {
                        if (st.error != null) {
                            Group {
                                ListRow(
                                    "Not synced with Mordin",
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
                    if (nav.askShown && (st.loaded || nav.page == Tasks)) {
                        val hint = if (nav.page == Tasks) "Add a task" else "Add a task or ask"
                        AskBar(hub, st, profile, now, placeholder = hint)
                    }
                }
                SnackHost(snack, Modifier.align(Alignment.BottomCenter), hub.shell.snackFloor)
            }
        }
        CodexSheetsHost(hub, st, nav, profile, now, actions, ops, editing, snack)
    }
}

private fun onTasks(nav: CodexNav) = nav.route == null && nav.page == Tasks

private fun loadingText(nav: CodexNav) = if (onTasks(nav)) "Loading tasks…" else "Loading Mordin…"

// Go through and the pages that have a name of their own.
private val OWN_HEADER = listOf("meeting:", "series:", "person:", "wiki:")

private fun goesThrough(route: String?) = route == GO_THROUGH || route == GO_PEOPLE

// Null for what Home counts as needing you.
@Composable
private fun onlyOf(route: String?, st: CodexState, profile: String?, now: Long): List<Need>? =
    remember(route, st.items, profile, now / MINUTE_MS) {
        if (route == GO_PEOPLE) peopleNeeds(st.items, profile, now) else null
    }

private fun ownHeader(route: String?, st: CodexState) =
    goesThrough(route) || (st.loaded && route != null && OWN_HEADER.any { route.startsWith(it) })

private fun searchOf(nav: CodexNav): (() -> Unit)? = when {
    nav.route != null -> null
    nav.page == Tasks -> { { nav.searching = true } }
    nav.page == Overview -> { { nav.go(Search) } }
    nav.page == Extra("meetings") -> { { nav.push(MEETING_SEARCH) } }
    else -> null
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
            page == Overview -> homeTitle(now)
            else -> DRAWER_ROWS.firstOrNull { it.first == page }?.second.orEmpty()
        },
        back = if (nav.sub) nav::back else null,
        onMenu = if (nav.sub) null else onMenu,
        profileLabel = filterKey.takeIf { it != "all" && !nav.sub }?.let { profileLabel(it) },
        onSearch = searchOf(nav),
        onDisplay = if (nav.route == null && page == Board) { { nav.boardDisplay = true } } else null,
        menu = pageMenu(hub, nav),
        area = page.key.takeIf { nav.route == null },
        add = pageAdd(hub, nav, profile, now),
    )
}

private fun pageMenu(hub: Hub, nav: CodexNav): (@Composable (() -> Unit) -> Unit)? =
    if (nav.route == null && nav.page == Extra("wiki")) {
        { close -> LibraryMenu(hub, nav::push, close) }
    } else {
        null
    }

// Starts a meeting without a time to write in; null when it could not be saved.
private fun takeNotes(hub: Hub, profile: String?, now: Long): String? {
    val row = newNotes(if (profile == PERSONAL) PERSONAL else WORK, now)
    return row.key.takeIf { hub.codex.add(row) }
}

// The header's + on the pages that have something to add.
private fun pageAdd(hub: Hub, nav: CodexNav, profile: String?, now: Long): (@Composable () -> Unit)? {
    val ask = { what: PageAsk -> hub.shell.pageAsk.value = what }
    return when {
        hub.readOnly || nav.route != null -> null
        nav.page == Extra("jobs") -> { { IconBtn("add", "New routine", { ask(PageAsk.NewRoutine) }) } }
        nav.page == Extra("wiki") -> { { LibraryAdd(ask) } }
        nav.page == Extra("meetings") -> {
            { IconBtn("add", "Take notes", { takeNotes(hub, profile, now)?.let { nav.push("meeting:$it") } }) }
        }
        else -> null
    }
}

@Composable
private fun LibraryAdd(onAsk: (PageAsk) -> Unit) = MoreButton("Add", icon = "add") { close ->
    MenuItem("New page", "book", {
        close()
        onAsk(PageAsk.NewPage)
    })
    MenuItem("Propose claim", "checklist", {
        close()
        onAsk(PageAsk.ProposeClaim)
    })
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
private fun ListsDrawer(page: CodexPage, go: (CodexPage) -> Unit, onStatus: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(vertical = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text(
            "Mordin",
            style = Type.title,
            color = av.fg,
            modifier = Modifier.padding(horizontal = Tokens.sp4 + Tokens.listPad, vertical = Tokens.sp4)
        )
        DRAWER_ROWS.filter { it.first != Search }.forEach { (id, label, icon) ->
            if (id == Board) {
                Text(
                    "Other",
                    style = Type.label,
                    color = av.fgMuted,
                    modifier = Modifier.padding(
                        start = Tokens.sp4 + Tokens.listPad,
                        top = Tokens.sp8,
                        bottom = Tokens.sp2
                    )
                )
            }
            DrawerRow(label, icon, page == id) { go(id) }
        }
        DrawerRow("Status", "pulse", false, onStatus)
    }
}

@Composable
private fun DrawerRow(label: String, icon: String, on: Boolean, onClick: () -> Unit) = ListRow(
    if (on) AnnotatedString(label, SpanStyle(fontWeight = FontWeight.Medium)) else label,
    leading = { AvIcon(icon) },
    // The icon box is as wide as the glyph, so icon, title and Other all start 24dp in.
    leadMin = Tokens.icon,
    selected = on,
    compact = true,
    modifier = Modifier.padding(horizontal = Tokens.sp4).clip(RoundedCornerShape(Tokens.radius)),
    onClick = onClick
)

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
    val words = SearchWords(rememberSaveable { mutableStateOf("") }, rememberSaveable { mutableStateOf("all") })
    var searchRecent by remember { mutableStateOf(hub.searchRecent()) }
    val setRecent = { r: SearchRecent ->
        searchRecent = r
        hub.setSearchRecent(r)
    }
    val pages = rememberSaveableStateHolder()
    val tasksAt by hub.shell.tasksAt.collectAsStateWithLifecycle()
    val kept = remember { mutableSetOf<String>() }
    val live = routesOf(nav.routeText) + page.key
    (kept - live.toSet()).forEach {
        pages.removeState(it)
        kept.remove(it)
    }
    extra?.let { kept += it }
    when {
        !st.loaded -> Loading(loadingText(nav))
        extra == "search" || (extra == null && page == Search) -> SearchPage(
            st,
            SearchShow(profile ?: "all", hub::setCodexFilter),
            words,
            SearchMemory(searchRecent, setRecent),
            SearchLinks(nav::openRow, meeting, nav::push),
            hub.meetings::searchTranscripts
        )
        goesThrough(extra) -> {
            val only = onlyOf(extra, st, profile, now)
            GoThroughPage(hub, st, profile, now, ops.replies, nav::openRow, nav::pop, only = only)
        }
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
                nav::toggleChip,
                nav::push,
                nav::pop,
                nav::openRow
            )
        }
        page == Overview -> OverviewPage(
            hub,
            st,
            profile,
            now,
            actions,
            HomeLinks(nav::openRow, meeting, {
                hub.shell.tasksAt.value = it
                nav.onPage(Tasks)
            }, { nav.push(GO_THROUGH) }, { hub.shell.status.value = true })
        )
        page == Tasks -> TasksPage(
            st,
            profile,
            now,
            actions,
            TaskSearch(nav.searching, nav.query, { nav.query = it }, searchRecent, setRecent),
            TaskPicks(nav.picked) { nav.picked = it },
            taskLinks(hub, nav, tasksAt) {
                words.query = it
                words.scope = "all"
                nav.push("search")
            }
        )
        else -> BoardScreen(hub, st, nav, profile, now)
    }
}

private fun taskLinks(hub: Hub, nav: CodexNav, focus: String?, searchAll: (String) -> Unit) = TaskLinks(
    nav::openRow,
    searchAll,
    goThrough = { nav.push(GO_PEOPLE) },
    focus = focus,
    focused = { hub.shell.tasksAt.value = null },
    retry = nav.onRefresh
)

@Composable
private fun BoardScreen(hub: Hub, st: CodexState, nav: CodexNav, profile: String?, now: Long) {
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
        val from = taskMeeting(row, st.meetings)
        EditorSheet(hub, row, st.items, st.meetings, now, actions, ops.replies, from, {
            nav.push(
                "meeting:${it.key}"
            )
        }, askAbout, { chatText = it }, { id ->
            scope.launch {
                if (hub.openSaved(id)) {
                    nav.editKey = null
                    hub.link.value = DeepLink(view = "agents")
                }
            }
        }) { nav.editKey = null }
    }
    chatText?.let { text ->
        val live by hub.store.state.select { it.live }
        val sessionCwd by hub.store.state.select { it.session?.cwd }
        val ws by hub.workspace.collectAsStateWithLifecycle()
        LaunchedEffect(Unit) { hub.refreshWorkspace() }
        val (here, choices) = newChatChoices(groupByRepo(live, ws), ws, sessionCwd)
        NewChatSheet(hub, null, choices, onDismiss = { chatText = null }, initial = here, text = text)
    }
    val status by hub.shell.status.collectAsStateWithLifecycle()
    if (status) {
        StatusSheet(hub, st, now, { hub.shell.status.value = false }) {
            hub.shell.status.value = false
            nav.push(it)
        }
    }
    if (nav.adding) {
        AddSheet(hub, profile, now, {
            nav.adding = false
        }) { added ->
            scope.launch { show("Task · $added", null, SNACK_MS) }
        }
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
    area: String? = null,
    add: (@Composable () -> Unit)? = null
) {
    PageHeader(
        title,
        back,
        onMenu = onMenu,
        trailing = profileLabel
    ) {
        if (onSearch != null) IconBtn("search", if (area == Tasks.key) "Search tasks" else "Search", onSearch)
        if (onDisplay != null) IconBtn("settings", "Display", onDisplay)
        add?.invoke()
        if (menu != null) MoreButton { close -> menu(close) }
    }
}
