package no.pradhan.agentview.nativeapp.codex

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.app.CARD_ROUTE
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.ExtraContent
import no.pradhan.agentview.nativeapp.app.LibraryMenu
import no.pradhan.agentview.nativeapp.app.NEW_CARD
import no.pradhan.agentview.nativeapp.app.PROJECT_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.app.codexPlace
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.searchRecent
import no.pradhan.agentview.nativeapp.app.hub.setCodexFilter
import no.pradhan.agentview.nativeapp.app.hub.setSearchRecent
import no.pradhan.agentview.nativeapp.app.meetingRoutes
import no.pradhan.agentview.nativeapp.app.menu.openMenu
import no.pradhan.agentview.nativeapp.app.routeTitle
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.codex.CodexPage.Board
import no.pradhan.agentview.nativeapp.codex.CodexPage.Extra
import no.pradhan.agentview.nativeapp.codex.CodexPage.Overview
import no.pradhan.agentview.nativeapp.codex.CodexPage.Projects
import no.pradhan.agentview.nativeapp.codex.CodexPage.Tasks
import no.pradhan.agentview.nativeapp.codex.board.BoardActions
import no.pradhan.agentview.nativeapp.codex.board.BoardHeader
import no.pradhan.agentview.nativeapp.codex.board.BoardLinks
import no.pradhan.agentview.nativeapp.codex.board.BoardPage
import no.pradhan.agentview.nativeapp.codex.board.BoardSheets
import no.pradhan.agentview.nativeapp.codex.board.CardScreen
import no.pradhan.agentview.nativeapp.codex.board.ProjectActions
import no.pradhan.agentview.nativeapp.codex.board.ProjectLinks
import no.pradhan.agentview.nativeapp.codex.board.ProjectPage
import no.pradhan.agentview.nativeapp.codex.board.ProjectsHeader
import no.pradhan.agentview.nativeapp.codex.board.ProjectsPage
import no.pradhan.agentview.nativeapp.codex.meetings.MEETING_SEARCH
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingFilter
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingStart
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingsListPage
import no.pradhan.agentview.nativeapp.codex.meetings.meetings
import no.pradhan.agentview.nativeapp.codex.meetings.newNotes
import no.pradhan.agentview.nativeapp.codex.overview.AskBar
import no.pradhan.agentview.nativeapp.codex.overview.DAY_ROUTES
import no.pradhan.agentview.nativeapp.codex.overview.DayLinks
import no.pradhan.agentview.nativeapp.codex.overview.DayPages
import no.pradhan.agentview.nativeapp.codex.overview.DayPlanning
import no.pradhan.agentview.nativeapp.codex.overview.GO_THROUGH
import no.pradhan.agentview.nativeapp.codex.overview.GoThroughPage
import no.pradhan.agentview.nativeapp.codex.overview.TODAY_ROUTE
import no.pradhan.agentview.nativeapp.codex.plan.PLAN_ROUTE
import no.pradhan.agentview.nativeapp.codex.plan.PlanLinks
import no.pradhan.agentview.nativeapp.codex.plan.PlanPage
import no.pradhan.agentview.nativeapp.codex.same.SAME_ROUTE
import no.pradhan.agentview.nativeapp.codex.same.SamePage
import no.pradhan.agentview.nativeapp.codex.search.SearchLinks
import no.pradhan.agentview.nativeapp.codex.search.SearchMemory
import no.pradhan.agentview.nativeapp.codex.search.SearchPage
import no.pradhan.agentview.nativeapp.codex.search.SearchRecent
import no.pradhan.agentview.nativeapp.codex.search.SearchShow
import no.pradhan.agentview.nativeapp.codex.search.SearchWords
import no.pradhan.agentview.nativeapp.codex.search.foundTask
import no.pradhan.agentview.nativeapp.codex.sheets.EditorSheet
import no.pradhan.agentview.nativeapp.codex.tasks.ALL_FIND
import no.pradhan.agentview.nativeapp.codex.tasks.AddSheet
import no.pradhan.agentview.nativeapp.codex.tasks.TASKS_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.TaskLinks
import no.pradhan.agentview.nativeapp.codex.tasks.TaskPicks
import no.pradhan.agentview.nativeapp.codex.tasks.TasksPage
import no.pradhan.agentview.nativeapp.codex.tasks.meetingTitles
import no.pradhan.agentview.nativeapp.codex.tasks.noteOf
import no.pradhan.agentview.nativeapp.codex.tasks.routeOf
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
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
import no.pradhan.agentview.nativeapp.codex.thread.Trouble
import no.pradhan.agentview.nativeapp.codex.thread.answerCard
import no.pradhan.agentview.nativeapp.codex.thread.pickCard
import no.pradhan.agentview.nativeapp.codex.thread.runningQuestion
import no.pradhan.agentview.nativeapp.codex.thread.syncEvery
import no.pradhan.agentview.nativeapp.codex.told.TOLD_ROUTE
import no.pradhan.agentview.nativeapp.codex.told.ToldPage
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.ops.CONNECTORS_URL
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
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.openLink
import no.pradhan.agentview.nativeapp.ui.select

// What a Mordin screen shows and has open: a page, or a route of ExtraRoutes.kt.
private class CodexNav(val page: CodexPage, val route: String?, val push: (String) -> Unit, val pop: () -> Unit) {
    var onTab: (Tab) -> Unit = {}
    var onRefresh: () -> Unit = {}

    var editKey by mutableStateOf<String?>(null)
    var adding by mutableStateOf(false)

    // The day a new task is for, from the page of a day.
    var addDay by mutableStateOf<Long?>(null)
    var chips by mutableStateOf(emptySet<String>())
    var picked by mutableStateOf<Set<String>?>(null)

    val board = BoardSheets()

    val extra get() = route ?: (page as? Extra)?.root

    // The box is under the thread and under Tasks, not while you pick there.
    val askShown get() = route == null && (page == Overview || (page == Tasks && picked == null))

    // A task or a project you type in has no pull: the scroll to the cursor as the keyboard opens counts as one.
    val typed get() = route?.startsWith(CARD_ROUTE) == true || route?.startsWith(PROJECT_ROUTE) == true

    fun toggleChip(c: String) { chips = if (c in chips) chips - c else chips + c }
    fun openRow(r: Row) { editKey = r.key }

    fun add(day: Long? = null) {
        addDay = day
        adding = true
    }

    fun saved() = listOf(editKey.orEmpty(), chips.joinToString(","), "$adding", addDay?.toString().orEmpty())

    fun restored(s: List<String>) = apply {
        val next = s.iterator()::next
        editKey = next().ifEmpty { null }
        chips = next().split(',').filter { it.isNotEmpty() }.toSet()
        adding = next().toBoolean()
        addDay = next().toLongOrNull()
    }
}

@Composable
private fun rememberCodexNav(hub: Hub, page: CodexPage, route: String?, onBack: () -> Unit): CodexNav {
    val back by rememberUpdatedState(onBack)
    val new = { CodexNav(page, route, { hub.go(codexPlace(it)) }, { back() }) }
    return rememberSaveable(saver = listSaver({ it.saved() }, { new().restored(it) }), init = new)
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

// One of the tabs Mordin, Tasks and Meetings, a page of the menu such as Library, or a route over them, of the work
// profile, the personal profile or both.
@Composable
fun CodexScreen(hub: Hub, page: CodexPage = Overview, route: String? = null, onBack: () -> Unit = {}) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val filterKey by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filterKey.takeIf { it != "all" }
    val nav = rememberCodexNav(hub, page, route, onBack)
    var refreshing by remember { mutableStateOf(false) }
    val now = rememberCodexNow(hub, st)
    val scope = rememberCoroutineScope()
    val (actions, ops) = remember(hub) { codexOps(hub) }
    val editing = nav.editKey?.let { k -> st.items.firstOrNull { it.key == k && !it.deleted } }
    OpenOnPage(hub, nav, filterKey, gone = editing == null && st.loaded)
    val refresh = {
        scope.launch {
            refreshing = true
            hub.codex.sync()
            refreshing = false
        }
        Unit
    }
    nav.onRefresh = refresh
    nav.onTab = { tab -> hub.move { it.go(Place(tab.route)).tap(tab) } }
    val titles = remember(st.meetings) { meetingTitles(st.meetings) }
    CompositionLocalProvider(LocalMeetingTitles provides titles) {
        Box(Modifier.fillMaxSize().background(av.bg)) {
            Column(Modifier.align(Alignment.TopCenter).widthIn(max = Tokens.pageMax).fillMaxSize()) {
                if (!ownHeader(nav.route, st)) {
                    CodexHeader(hub, st, nav, profile, filterKey, now)
                }
                if (!saysItself(nav, st)) SyncLine(st, now, refresh)
                PullToRefresh(refreshing, refresh, Modifier.weight(1f), enabled = !nav.typed) {
                    CodexBody(hub, st, nav, profile, now, actions, ops)
                }
                PageBox(hub, st, nav, profile, now)
            }
        }
        CodexSheetsHost(hub, st, nav, profile, now, actions, ops, editing)
    }
}

private fun codexOps(hub: Hub): Pair<TaskActions, CodexOps> {
    val say = { text: String, undo: (() -> Unit)? -> hub.notify(text, undo) }
    val replies = ReplyOps(hub.api, hub.writes, hub.codex, say, hub.replies.last)
    return TaskActions(hub.codex, say) to CodexOps(PinActions(hub.codex, say), ReviewOps(hub.codex, say), replies)
}

// The Add task sheet a shortcut asks for, and what closes by itself or with Back. gone: the open task is not there.
@Composable
private fun OpenOnPage(hub: Hub, nav: CodexNav, filterKey: String, gone: Boolean) {
    val addRequest by hub.shell.addTask.collectAsStateWithLifecycle()
    LaunchedEffect(addRequest) {
        if (addRequest && onThread(nav)) {
            nav.add()
            hub.shell.addTask.value = false
        }
    }
    val openTask by hub.shell.openTask.collectAsStateWithLifecycle()
    LaunchedEffect(openTask) {
        if (openTask != null && onTasks(nav)) {
            nav.editKey = openTask
            hub.shell.openTask.value = null
        }
    }
    LaunchedEffect(gone, nav.editKey) { if (gone) nav.editKey = null }
    LaunchedEffect(filterKey, nav.route) { nav.picked = null }
    BackHandler(nav.picked != null) { nav.picked = null }
}

@Composable
private fun SyncLine(st: CodexState, now: Long, onRetry: () -> Unit) {
    if (st.reconnecting) {
        Group { ListRow("Reconnecting to Mordin…", syncedAt(st.lastSync, now), muted = true) }
    } else if (st.error != null) {
        Group {
            ListRow(
                "Not synced with Mordin",
                syncedAt(st.lastSync, now),
                trailing = { Button("Retry", onRetry, size = ButtonSize.Sm) }
            )
        }
    }
}

@Composable
private fun PageBox(hub: Hub, st: CodexState, nav: CodexNav, profile: String?, now: Long) {
    if (!nav.askShown) return
    val hint = if (nav.page == Tasks) "Add a task" else "Add a task or ask"
    AskBar(hub, st, profile, now, tabOf(nav.page) ?: Tab.Codex, nav.onTab, placeholder = hint)
}

private fun onTasks(nav: CodexNav) = nav.route == null && nav.page == Tasks

private val MEETINGS = Extra("meetings")

private fun onMeetings(nav: CodexNav) = nav.route == null && nav.page == MEETINGS

private fun onBoard(nav: CodexNav) = nav.route == null && nav.page == Board

private fun onProjects(nav: CodexNav) = nav.route == null && nav.page == Projects

private fun onThread(nav: CodexNav) = nav.route == null && nav.page == Overview

// Tasks, Board, Projects and Meetings say on the page that they load or could not, and the thread that Mordin is out of
// reach.
private fun saysItself(nav: CodexNav, st: CodexState) = when {
    onThread(nav) -> threadSaysOffline(st)
    onTasks(nav) || onBoard(nav) || onProjects(nav) -> !st.loaded || neverSynced(st)
    onMeetings(nav) -> !st.loaded || (neverSynced(st) && liveRows(st.meetings).isEmpty())
    else -> false
}

// The shell leaves out its own Offline line then.
internal fun threadSaysOffline(st: CodexState) = st.loaded && st.error != null

// The box stands under it already.
@Composable
private fun TextLoading() = Text(
    "Loading…",
    Modifier.fillMaxWidth().padding(top = Tokens.loadingTop),
    style = Type.body,
    color = av.fgMuted,
    textAlign = TextAlign.Center
)

@Composable
private fun PageLoading(nav: CodexNav) =
    if (onThread(nav) || onTaskPages(nav) || onDayPages(nav)) TextLoading() else Loading(loadingText(nav))

private fun loadingText(nav: CodexNav) = when {
    onMeetings(nav) -> "Loading meetings…"
    else -> "Loading Mordin…"
}

// Go through and the pages that have a name of their own.
private val OWN_HEADER =
    listOf("meeting:", "series:", "person:", "wiki:", CARD_ROUTE, PROJECT_ROUTE, SAME_ROUTE, TOLD_ROUTE, TASKS_ROUTE) +
        PLAN_ROUTE

private fun ownHeader(route: String?, st: CodexState) = route == GO_THROUGH ||
    (st.loaded && route != null && (route in DAY_ROUTES || OWN_HEADER.any { route.startsWith(it) }))

private fun searchOf(nav: CodexNav): (() -> Unit)? = when {
    nav.route != null -> null
    nav.page == Tasks -> { { nav.push(ALL_FIND) } }
    nav.page == Overview -> { { nav.push("search") } }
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
    if (onBoard(nav)) {
        val add = { newTask(hub, st, nav) }
        return BoardHeader(st.items, hub.board, nav.board, add.takeUnless { hub.readOnly }, hub::openMenu)
    }
    if (onProjects(nav)) return ProjectsHeader(st.items, hub, nav.board, hub::openMenu)
    val extra = nav.extra
    CodexTopBar(
        title = when {
            extra != null -> routeTitle(extra, st)
            page == Overview -> "Mordin"
            else -> page.key.replaceFirstChar { it.uppercase() }
        },
        back = nav.pop.takeIf { nav.route != null },
        onMenu = hub::openMenu,
        profileLabel = filterKey.takeIf { it != "all" && nav.route == null }?.let { profileLabel(it) },
        onSearch = searchOf(nav),
        menu = pageMenu(hub, nav),
        area = page.key.takeIf { nav.route == null },
        filter = if (onMeetings(nav)) { { MeetingFilter(hub) } } else null,
        add = pageAdd(hub, nav, profile, now),
    )
}

private fun pageMenu(hub: Hub, nav: CodexNav): (@Composable (() -> Unit) -> Unit)? =
    if (nav.route == null && nav.page == Extra("wiki")) {
        { close -> LibraryMenu(hub, nav.push, close) }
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
        nav.page == Tasks -> { { IconBtn("add", "Add task", { nav.add() }) } }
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

// All of today and the pages that lead on from it.
private fun onDayPages(nav: CodexNav) = nav.extra?.let { it in DAY_ROUTES || it.startsWith(PLAN_ROUTE) } == true

// The Tasks tab and the pages over it with its lists.
private fun onTaskPages(nav: CodexNav) = nav.extra?.startsWith(TASKS_ROUTE) ?: (nav.page == Tasks)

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
    val words = SearchWords(
        rememberSaveable { mutableStateOf(nav.route.orEmpty().substringAfter('#', "")) },
        rememberSaveable { mutableStateOf("all") }
    )
    var searchRecent by remember { mutableStateOf(hub.searchRecent()) }
    val setRecent = { r: SearchRecent ->
        searchRecent = r
        hub.setSearchRecent(r)
    }
    when {
        onBoard(nav) -> BoardScreen(hub, st, nav)
        onProjects(nav) -> ProjectsScreen(hub, st, nav)
        !st.loaded -> PageLoading(nav)
        extra?.startsWith(CARD_ROUTE) == true -> CardScreen(hub, st, extra, nav.pop, { row ->
            nav.pop()
            nav.push(CARD_ROUTE + row.key)
        }) { nav.push(CARD_ROUTE + it.key) }
        extra?.startsWith(PROJECT_ROUTE) == true -> ProjectScreen(hub, st, extra.removePrefix(PROJECT_ROUTE), nav)
        extra?.startsWith("search") == true -> SearchPage(
            st,
            SearchShow(profile ?: "all", hub::setCodexFilter),
            words,
            SearchMemory(searchRecent, setRecent),
            SearchLinks(nav::openRow, meeting, nav.push),
            hub.meetings::searchTranscripts
        )
        extra == GO_THROUGH -> GoThroughPage(hub, st, profile, now, ops.replies, nav::openRow, nav.pop)
        onTaskPages(nav) -> {
            val found = { query: String, r: Row -> setRecent(foundTask(searchRecent, query, r.key)) }
            val picks = TaskPicks(nav.picked) { nav.picked = it }
            // Mordin reads what his Claude account is connected to.
            val browse = openLink()
            TasksPage(st, profile, now, actions, extra, picks, taskLinks(hub, nav, found) { browse(CONNECTORS_URL) })
        }
        extra != null -> ExtraPage(hub, st, nav, profile, now, actions, ops)
        else -> MordinPage(hub, st, nav, profile, now, ops.replies)
    }
}

private fun opensOf(hub: Hub, nav: CodexNav, browse: (String) -> Unit) = object : CardOpens {
    override fun open(to: Opens) = when (to) {
        is Opens.Task -> nav.openRow(to.row)
        is Opens.Meeting -> nav.push("meeting:${to.row.key}")
        is Opens.Page -> nav.push("wiki:${to.row.key}")
        is Opens.Link -> browse(to.url)
        Opens.Finance -> hub.link.value = DeepLink(page = "finance")
        Opens.Told -> nav.push(TOLD_ROUTE)
    }

    override fun chat(id: String) {
        hub.link.value = DeepLink(chat = id)
    }

    override fun page(route: String) = nav.push(route)

    override fun retry() {
        if (!hub.connected.value) hub.retry()
        nav.onRefresh()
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
    replies: ReplyOps
) {
    // Text in the box changes a draft only while the thread is open.
    val last = hub.replies.last
    DisposableEffect(hub) {
        last.open = true
        onDispose {
            last.open = false
            hub.replies.change.open = null
        }
    }
    val opens = opensOf(hub, nav, openLink())
    var brief by rememberSaveable { mutableStateOf(false) }
    val briefAsked by hub.shell.openBrief.collectAsStateWithLifecycle()
    LaunchedEffect(briefAsked) {
        if (!briefAsked) return@LaunchedEffect
        brief = true
        hub.shell.openBrief.value = false
    }
    // The form, result or session a job's or routine's card opened.
    var sheet by rememberSaveable { mutableStateOf<RowSheet?>(null) }
    val ops = remember(hub) { ThreadOps(hub.codex) }
    val say = { said: String, undo: (() -> Unit)? -> hub.notify(said, undo) }
    val rowCards = RowCardDoes(ops, say, { nav.push("job:${it.key}") }) { sheet = it }
    val tasks = remember(hub) { TaskActions(hub.codex, { text, undo -> last.say(text, undo) }) }
    val does = ThreadDoes(
        ops,
        runningQuestion(st.thread, profile, st.reached) != null,
        opens::open,
        { m ->
            ops.undo(m)
            // Its words are in the box again, unless others are.
            if (hub.codexDraft.value.isBlank()) hub.setCodexDraft(m.row.text.orEmpty())
        },
        { q -> hub.askCodex(askIn(st, q.text.orEmpty(), q.profile), q.profile) },
        { brief = true },
        rowCards
    )
    val log = remember(hub) { CardLog(PrefsKeyValue(hub.prefs)) }
    val trouble = remember(hub) { Trouble() }
    val cards = CardDoes(log, opens, tasks, replies, hub::answerCard, hub::pickCard)
    ThreadPage(st, profile, now, does) { last -> MordinSays(hub, st, profile, now, last, cards, trouble) }
    sheet?.let { RowCardSheets(hub, st, now, it, rowCards, { to -> sheet = to }, opens::open) }
    if (!brief) return
    val start = { card: String? ->
        brief = false
        log.chosen = card
    }
    val today = {
        brief = false
        nav.push(TODAY_ROUTE)
    }
    BriefSheet(hub, st, profile, now, log, BriefLinks(start, today) { brief = false })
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
    when {
        extra.startsWith(SAME_ROUTE) -> SamePage(hub, st, extra, ops.replies, nav.pop)
        extra.startsWith(TOLD_ROUTE) -> ToldPage(hub, st, profile, extra, nav.push, nav.pop)
        extra in DAY_ROUTES -> {
            val add = { nav.add() }.takeUnless { hub.readOnly }
            val plan = DayPlanning(hub.dayPlan, hub.shell.snackFloor).takeUnless { hub.readOnly }
            val links = DayLinks(nav::openRow, { nav.push("meeting:${it.key}") }, nav.push, nav.pop, add, plan)
            DayPages(extra, st, profile, now, actions, links)
        }
        extra.startsWith(PLAN_ROUTE) -> {
            val open = { r: Row -> if (r.table == "meetings") nav.push("meeting:${r.key}") else nav.openRow(r) }
            val links = PlanLinks(open, nav.push, nav.pop, hub.shell.snackFloor)
            PlanPage(extra, st, profile, now, hub.dayPlan, actions, links)
        }
        extra == MEETINGS.root -> {
            val start = MeetingStart({ takeNotes(hub, nav, profile, now) }, nav.onRefresh)
            MeetingsListPage(hub, st, profile, now, meetingRoutes(nav.push), start)
        }
        else -> ExtraContent(
            extra,
            hub,
            st,
            profile,
            now,
            actions,
            ops,
            nav.chips,
            nav::toggleChip,
            nav.push,
            nav.pop,
            nav::openRow
        )
    }
}

private fun taskLinks(hub: Hub, nav: CodexNav, found: (String, Row) -> Unit, reads: () -> Unit) = TaskLinks(
    nav::openRow,
    { view -> routeOf(view, TODAY_ROUTE)?.let(nav.push) },
    nav.pop,
    { day: Long? -> nav.add(day) }.takeUnless { hub.readOnly },
    reads,
    found,
    nav.onRefresh
)

@Composable
private fun BoardScreen(hub: Hub, st: CodexState, nav: CodexNav) {
    val act = remember(hub) { BoardActions(hub.codex, hub::notify) }
    val links = BoardLinks({ nav.push(CARD_ROUTE + it.key) }, { newTask(hub, st, nav) }, nav.onRefresh)
    BoardPage(st, hub.readOnly, hub.board, act, nav.board, links)
}

@Composable
private fun ProjectsScreen(hub: Hub, st: CodexState, nav: CodexNav) {
    val act = remember(hub) { ProjectActions(hub.codex, hub::notify) }
    ProjectsPage(hub, st, act, nav.board, { nav.push(PROJECT_ROUTE + it) }, nav.onRefresh)
}

@Composable
private fun ProjectScreen(hub: Hub, st: CodexState, name: String, nav: CodexNav) {
    val links = ProjectLinks(
        nav.pop,
        renamed = {
            nav.pop()
            nav.push(PROJECT_ROUTE + it)
        },
        open = { nav.push(CARD_ROUTE + it.key) },
        add = {
            hub.board.new.begin(it)
            hub.board.new.project(it)
            nav.push(NEW_CARD)
        }
    )
    ProjectPage(hub, st, name, links)
}

private fun newTask(hub: Hub, st: CodexState, nav: CodexNav) {
    hub.board.new.begin(hub.board.rows(st.items).project)
    nav.push(NEW_CARD)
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
    editing: Row?
) {
    val scope = rememberCoroutineScope()
    val give: (Row) -> Unit = { r ->
        hub.askCodex(taskChatPrompt(r.id, taskTitle(r), noteOf(r.text.orEmpty()), r.sourceUrl), r.profile)
    }
    editing?.let { row ->
        val from = taskMeeting(row, st.meetings)
        EditorSheet(hub, row, now, actions, ops.replies, from, {
            nav.push(
                "meeting:${it.key}"
            )
        }, give, { id ->
            scope.launch {
                if (hub.openSaved(id)) {
                    nav.editKey = null
                    hub.link.value = DeepLink(view = "agents")
                }
            }
        }) { nav.editKey = null }
    }
    if (nav.adding) {
        val day = nav.addDay
        AddSheet(hub, profile, st.meetings, now, day, { nav.adding = false }) {
            hub.undoable.tryEmit(Undoable("Your words are kept", SNACK_MS, { nav.add(day) }, "Go on"))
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
        filter?.invoke()
        add?.invoke()
        if (menu != null) MoreButton { close -> menu(close) }
    }
}
