package no.pradhan.agentview.nativeapp.codex

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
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
import no.pradhan.agentview.nativeapp.app.isMemoryRoute
import no.pradhan.agentview.nativeapp.app.meetingRoutes
import no.pradhan.agentview.nativeapp.app.menu.openMenu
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
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingFilter
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingStart
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingsListPage
import no.pradhan.agentview.nativeapp.codex.meetings.meetings
import no.pradhan.agentview.nativeapp.codex.meetings.newNotes
import no.pradhan.agentview.nativeapp.codex.overview.AskBar
import no.pradhan.agentview.nativeapp.codex.overview.GO_PEOPLE
import no.pradhan.agentview.nativeapp.codex.overview.GO_THROUGH
import no.pradhan.agentview.nativeapp.codex.overview.GoThroughPage
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.peopleNeeds
import no.pradhan.agentview.nativeapp.codex.sheets.AddSheet
import no.pradhan.agentview.nativeapp.codex.sheets.EditorSheet
import no.pradhan.agentview.nativeapp.codex.tasks.TaskLinks
import no.pradhan.agentview.nativeapp.codex.tasks.TaskPicks
import no.pradhan.agentview.nativeapp.codex.tasks.TaskSearch
import no.pradhan.agentview.nativeapp.codex.tasks.TasksPage
import no.pradhan.agentview.nativeapp.codex.tasks.meetingTitles
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.thread.BriefLinks
import no.pradhan.agentview.nativeapp.codex.thread.BriefSheet
import no.pradhan.agentview.nativeapp.codex.thread.CardDoes
import no.pradhan.agentview.nativeapp.codex.thread.CardLog
import no.pradhan.agentview.nativeapp.codex.thread.CardOpens
import no.pradhan.agentview.nativeapp.codex.thread.MordinSays
import no.pradhan.agentview.nativeapp.codex.thread.Opens
import no.pradhan.agentview.nativeapp.codex.thread.RowCardDoes
import no.pradhan.agentview.nativeapp.codex.thread.RowCardSheets
import no.pradhan.agentview.nativeapp.codex.thread.RowSheet
import no.pradhan.agentview.nativeapp.codex.thread.ThreadDoes
import no.pradhan.agentview.nativeapp.codex.thread.ThreadOps
import no.pradhan.agentview.nativeapp.codex.thread.ThreadPage
import no.pradhan.agentview.nativeapp.codex.thread.runningQuestion
import no.pradhan.agentview.nativeapp.codex.thread.syncEvery
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.sessions.answerAsk
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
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
import no.pradhan.agentview.nativeapp.ui.SnackHost
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberShowSnack
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.openLink

private class CodexNav(private val pageS: MutableState<CodexPage>, private val routeS: MutableState<String>, private val editS: MutableState<String?>, private val addingS: MutableState<Boolean>, private val chipS: MutableState<String>, private val searchingS: MutableState<Boolean>, private val queryS: MutableState<String>, private val pickS: MutableState<Set<String>?>) {
    var onMemory: (String) -> Unit = {}
    var onLeave: () -> Unit = {}
    var home: CodexPage = Overview
    var open = ""

    var onTab: (Tab) -> Unit = {}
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
    val away get() = page != home
    val chips get() = chipS.value.split(',').filter { it.isNotEmpty() }.toSet()

    // The box is under the thread and under Tasks, not while you search or pick there.
    val askShown get() = route == null && (page == Overview || (page == Tasks && !searching && picked == null))

    fun push(r: String) {
        if (isMemoryRoute(r)) onMemory(r) else routeText = pushRoute(routeText, r)
    }

    // The route the screen opened on is its first page, so Back there leaves it.
    fun pop() {
        if (open.isNotEmpty() && routeText == open) onLeave() else routeText = popRoute(routeText)
    }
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
            page = home
        }
    }
    fun top() {
        picked = null
        searching = false
        query = ""
        go(home)
    }
}

@Composable
private fun rememberCodexNav(home: CodexPage, open: String, onLeave: () -> Unit, onMemory: (String) -> Unit) = CodexNav(
    rememberSaveable(stateSaver = CodexPageSaver) { mutableStateOf(home) },
    rememberSaveable { mutableStateOf(open) },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf(false) },
    rememberSaveable { mutableStateOf("") },
    remember { mutableStateOf<Set<String>?>(null) },
).also {
    it.onMemory = onMemory
    it.onLeave = onLeave
    it.home = home
    it.open = open
}

@Composable
private fun rememberCodexNow(hub: Hub, st: CodexState): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val origin by hub.origin.collectAsStateWithLifecycle()
    WhileStarted(origin) {
        while (true) {
            now = System.currentTimeMillis()
            hub.codex.sync()
            waitForSync(hub.codex)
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

// A question asked meanwhile ends a long wait.
private suspend fun waitForSync(store: CodexStore) {
    val every = syncEvery(store.state.value.thread)
    withTimeoutOrNull(every) { store.state.first { syncEvery(it.thread) < every } }
}

// What a link, a shortcut or a tap on the shown tab asks of its screen.
@Composable
private fun ShellRequests(hub: Hub, nav: CodexNav, tab: Tab?) {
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

// One of the tabs Mordin, Tasks and Meetings, or Library, Routines or Board as a screen of its own from the menu, of
// the work profile, the personal profile or both. `home` is the page it starts on, and `open` a route over that page.
// Links to a page and Add task come to the Mordin tab.
@Composable
fun CodexScreen(
    hub: Hub,
    home: CodexPage = Overview,
    open: String = "",
    onLeave: () -> Unit = {},
    onTab: (Tab) -> Unit = {}
) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val filterKey by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filterKey.takeIf { it != "all" }
    val nav = rememberCodexNav(home, open, onLeave) { hub.link.value = DeepLink(codexRoute = it) }
    ShellRequests(hub, nav, tabOf(home))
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
    BackHandler(enabled = nav.picked != null || nav.sub || nav.searching || nav.away) { nav.back() }
    val refresh = {
        scope.launch {
            refreshing = true
            hub.codex.sync()
            refreshing = false
        }
        Unit
    }
    nav.onRefresh = refresh
    nav.onTab = {
        hub.shell.tabTop.value = it
        onTab(it)
    }
    val titles = remember(st.meetings) { meetingTitles(st.meetings) }
    CompositionLocalProvider(LocalMeetingTitles provides titles) {
        Box(Modifier.fillMaxSize().background(av.bg)) {
            Column(Modifier.align(Alignment.TopCenter).widthIn(max = Tokens.pageMax).fillMaxSize()) {
                if (!ownHeader(nav.route, st)) {
                    CodexHeader(hub, st, nav, profile, filterKey, now)
                }
                if (saysItself(nav, st)) {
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
                    AskBar(hub, st, profile, now, tabOf(nav.page) ?: Tab.Codex, nav.onTab, placeholder = hint)
                }
            }
            SnackHost(snack, Modifier.align(Alignment.BottomCenter), hub.shell.snackFloor)
        }
        CodexSheetsHost(hub, st, nav, profile, now, actions, ops, editing, snack)
    }
}

private fun onTasks(nav: CodexNav) = nav.route == null && nav.page == Tasks

private val MEETINGS = Extra("meetings")

private fun onMeetings(nav: CodexNav) = nav.route == null && nav.page == MEETINGS

private fun onThread(nav: CodexNav) = nav.route == null && nav.page == Overview

// Tasks and Meetings say on the page that they load or could not, and the thread that Mordin is out of reach.
private fun saysItself(nav: CodexNav, st: CodexState) = when {
    onThread(nav) -> st.loaded && st.error != null
    onTasks(nav) -> !st.loaded || neverSynced(st)
    onMeetings(nav) -> !st.loaded || (neverSynced(st) && liveRows(st.meetings).isEmpty())
    else -> false
}

private fun loadingText(nav: CodexNav) = when {
    onTasks(nav) -> "Loading tasks…"
    onMeetings(nav) -> "Loading meetings…"
    else -> "Loading Mordin…"
}

// Go through and the pages that have a name of their own.
private val OWN_HEADER = listOf("meeting:", "series:", "person:", "wiki:")

private fun goesThrough(route: String?) = route == GO_THROUGH || route == GO_PEOPLE

// Null for what the thread counts as needing you.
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
    nav.page == MEETINGS -> { { nav.push(MEETING_SEARCH) } }
    else -> null
}

@Composable
private fun CodexHeader(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    filterKey: String,
    now: Long
) {
    val page = nav.page
    val extra = nav.extra
    CodexTopBar(
        title = when {
            extra != null -> routeTitle(extra, st)
            page == Overview -> "Mordin"
            else -> page.key.replaceFirstChar { it.uppercase() }
        },
        back = if (nav.sub || page == Search) nav::back else null,
        onMenu = hub::openMenu,
        profileLabel = filterKey.takeIf { it != "all" && !nav.sub }?.let { profileLabel(it) },
        onSearch = searchOf(nav),
        onDisplay = if (nav.route == null && page == Board) { { nav.boardDisplay = true } } else null,
        menu = pageMenu(hub, nav),
        area = page.key.takeIf { nav.route == null },
        filter = if (onMeetings(nav)) { { MeetingFilter(hub) } } else null,
        add = pageAdd(hub, nav, profile, now),
    )
}

private fun pageMenu(hub: Hub, nav: CodexNav): (@Composable (() -> Unit) -> Unit)? =
    if (nav.route == null && nav.page == Extra("wiki")) {
        { close -> LibraryMenu(hub, nav::push, close) }
    } else {
        null
    }

// Opens a new meeting without a time to write in, unless it could not be saved.
private fun takeNotes(hub: Hub, nav: CodexNav, profile: String?, now: Long) {
    val row = newNotes(if (profile == PERSONAL) PERSONAL else WORK, now)
    if (hub.codex.add(row)) nav.push("meeting:${row.key}")
}

// The header's + on the pages that have something to add.
private fun pageAdd(hub: Hub, nav: CodexNav, profile: String?, now: Long): (@Composable () -> Unit)? {
    val ask = { what: PageAsk -> hub.shell.pageAsk.value = what }
    return when {
        hub.readOnly || nav.route != null -> null
        nav.page == Extra("jobs") -> { { IconBtn("add", "New routine", { ask(PageAsk.NewRoutine) }) } }
        nav.page == Extra("wiki") -> { { LibraryAdd(ask) } }
        nav.page == MEETINGS -> { { IconBtn("add", "Take notes", { takeNotes(hub, nav, profile, now) }) } }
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
        extra != null -> pages.SaveableStateProvider(extra) { ExtraPage(hub, st, nav, profile, now, actions, ops) }
        page == Overview -> pages.SaveableStateProvider(page.key) {
            MordinPage(hub, st, nav, profile, now, actions, ops.replies)
        }
        page == Tasks -> TasksPage(
            st,
            profile,
            now,
            actions,
            TaskSearch(nav.searching, nav.query, { nav.query = it }, searchRecent, setRecent),
            TaskPicks(nav.picked) { nav.picked = it },
            taskLinks(nav) {
                words.query = it
                words.scope = "all"
                nav.push("search")
            }
        )
        else -> BoardScreen(hub, st, nav, profile, now)
    }
}

private fun opensOf(hub: Hub, nav: CodexNav, browse: (String) -> Unit) = object : CardOpens {
    override fun open(to: Opens) = when (to) {
        is Opens.Task -> nav.openRow(to.row)
        is Opens.Meeting -> nav.push("meeting:${to.row.key}")
        is Opens.Page -> nav.push("wiki:${to.row.key}")
        is Opens.Link -> browse(to.url)
        Opens.Finance -> hub.link.value = DeepLink(page = "finance")
    }

    override fun chat(id: String) {
        hub.link.value = DeepLink(chat = id)
    }

    override fun goThrough() = nav.push(GO_THROUGH)

    override fun status() {
        hub.shell.status.value = true
    }
}

// The thread, with what Mordin says now under it and the morning brief over it.
@Composable
private fun MordinPage(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps
) {
    // Text in the box changes a draft only while the thread is open.
    DisposableEffect(hub) { onDispose { hub.replies.change.open = null } }
    val opens = opensOf(hub, nav, openLink())
    // The day of the brief that is open; it is open again after Back from a meeting it led to.
    var brief by rememberSaveable { mutableStateOf<Long?>(null) }
    // The form, result or session a job's or routine's card opened.
    var sheet by rememberSaveable { mutableStateOf<RowSheet?>(null) }
    val ops = remember(hub) { ThreadOps(hub.codex) }
    val say = { said: String, undo: (() -> Unit)? -> hub.notify(said, undo) }
    val rowCards = RowCardDoes(ops, say, { nav.push("job:${it.key}") }) { sheet = it }
    val does = ThreadDoes(
        ops,
        runningQuestion(st.thread, profile, st.reached) != null,
        opens::open,
        { actions.done(it) },
        { q -> hub.askCodex(askIn(st, q.text.orEmpty(), q.profile), q.profile) },
        { m -> brief = m.row.long("from_at") },
        rowCards
    )
    val log = remember(hub) { CardLog(PrefsKeyValue(hub.prefs)) }
    val cards = CardDoes(log, opens, actions, replies, hub::answerAsk)
    ThreadPage(st, profile, now, does, nav.onRefresh) { last -> MordinSays(hub, st, profile, now, last, cards) }
    sheet?.let { RowCardSheets(hub, st, now, it, rowCards, { to -> sheet = to }, opens::open) }
    val day = brief ?: return
    val leave = { next: () -> Unit ->
        brief = null
        next()
    }
    val links = BriefLinks(
        opens::open,
        { leave { nav.adding = true } },
        { leave(opens::goThrough) },
        { leave {} }
    )
    BriefSheet(hub, st, profile, now, day, links)
}

// The Meetings list, or a page of ExtraRoutes.kt.
@Composable
private fun ExtraPage(
    hub: Hub,
    st: CodexState,
    nav: CodexNav,
    profile: String?,
    now: Long,
    actions: TaskActions,
    ops: CodexOps
) {
    val extra = nav.extra ?: return
    if (extra == MEETINGS.root) {
        val start = MeetingStart({ takeNotes(hub, nav, profile, now) }, nav.onRefresh)
        return MeetingsListPage(hub, st, profile, now, meetingRoutes(nav::push), start)
    }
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

private fun taskLinks(nav: CodexNav, searchAll: (String) -> Unit) = TaskLinks(
    nav::openRow,
    searchAll,
    goThrough = { nav.push(GO_PEOPLE) },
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
    chatText?.let { text -> NewSessionSheet(hub, text) { chatText = null } }
    if (nav.adding) {
        AddSheet(hub, profile, now, {
            nav.adding = false
        }) { added ->
            scope.launch { show("Task · $added", null, SNACK_MS) }
        }
    }
}

// A new session with its text filled in, for the project you pick.
@Composable
internal fun NewSessionSheet(hub: Hub, text: (String?) -> String, onDismiss: () -> Unit) {
    val live by hub.store.state.select { it.live }
    val sessionCwd by hub.store.state.select { it.session?.cwd }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { hub.refreshWorkspace() }
    val (here, choices) = newChatChoices(groupByRepo(live, ws), ws, sessionCwd)
    NewChatSheet(hub, null, choices, onDismiss = onDismiss, initial = here, text = text)
}

@Composable
private fun CodexTopBar(
    title: String,
    back: (() -> Unit)?,
    onMenu: () -> Unit,
    profileLabel: String?,
    onSearch: (() -> Unit)?,
    onDisplay: (() -> Unit)?,
    menu: (@Composable (() -> Unit) -> Unit)?,
    area: String? = null,
    filter: (@Composable () -> Unit)? = null,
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
        filter?.invoke()
        add?.invoke()
        if (menu != null) MoreButton { close -> menu(close) }
    }
}
