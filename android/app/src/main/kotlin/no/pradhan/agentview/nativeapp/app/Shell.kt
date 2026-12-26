package no.pradhan.agentview.nativeapp.app

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull
import no.pradhan.agentview.nativeapp.app.address.AddressHost
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatPlace
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.goBack
import no.pradhan.agentview.nativeapp.app.hub.notify
import no.pradhan.agentview.nativeapp.app.hub.openNew
import no.pradhan.agentview.nativeapp.app.hub.startUpdate
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.app.menu.AppMenu
import no.pradhan.agentview.nativeapp.app.menu.LIST_PAGES
import no.pradhan.agentview.nativeapp.app.menu.RESTART_WAITS
import no.pradhan.agentview.nativeapp.app.menu.STATUS
import no.pradhan.agentview.nativeapp.app.menu.TOOLS_ROUTE
import no.pradhan.agentview.nativeapp.app.menu.ToolsScreen
import no.pradhan.agentview.nativeapp.app.menu.featureOf
import no.pradhan.agentview.nativeapp.app.share.ShareSheet
import no.pradhan.agentview.nativeapp.app.update.UpdateBanner
import no.pradhan.agentview.nativeapp.chat.ChatScreen
import no.pradhan.agentview.nativeapp.chat.allwork.AllWorkPage
import no.pradhan.agentview.nativeapp.chat.allwork.PiecePage
import no.pradhan.agentview.nativeapp.chat.allwork.SavedChatPage
import no.pradhan.agentview.nativeapp.chat.changes.ChangesPage
import no.pradhan.agentview.nativeapp.chat.design.DesignPage
import no.pradhan.agentview.nativeapp.chat.findings.FindingsPage
import no.pradhan.agentview.nativeapp.chat.start.NewChatPage
import no.pradhan.agentview.nativeapp.chat.transcript.codeColors
import no.pradhan.agentview.nativeapp.chat.voice.VoiceHost
import no.pradhan.agentview.nativeapp.chat.waiting.WaitingPage
import no.pradhan.agentview.nativeapp.chat.work.SpecPage
import no.pradhan.agentview.nativeapp.codex.CodexScreen
import no.pradhan.agentview.nativeapp.codex.memory.MemoryScreen
import no.pradhan.agentview.nativeapp.codex.newTaskWaits
import no.pradhan.agentview.nativeapp.codex.overview.StatusHost
import no.pradhan.agentview.nativeapp.codex.rootOf
import no.pradhan.agentview.nativeapp.codex.threadSaysOffline
import no.pradhan.agentview.nativeapp.finance.FinanceScreen
import no.pradhan.agentview.nativeapp.net.OFFLINE_DELAY_MS
import no.pradhan.agentview.nativeapp.net.OfflineEvent
import no.pradhan.agentview.nativeapp.net.OfflineState
import no.pradhan.agentview.nativeapp.net.offlineBanner
import no.pradhan.agentview.nativeapp.ops.DeployScreen
import no.pradhan.agentview.nativeapp.ops.McpScreen
import no.pradhan.agentview.nativeapp.ops.PullsScreen
import no.pradhan.agentview.nativeapp.ops.UsageScreen
import no.pradhan.agentview.nativeapp.sessions.SessionsScreen
import no.pradhan.agentview.nativeapp.travel.TravelScreen
import no.pradhan.agentview.nativeapp.ui.AppScaffold
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.BadgedIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.ContentColor
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.LocalCodeColors
import no.pradhan.agentview.nativeapp.ui.LocalMenuDot
import no.pradhan.agentview.nativeapp.ui.LocalNotice
import no.pradhan.agentview.nativeapp.ui.NavRail
import no.pradhan.agentview.nativeapp.ui.RailItem
import no.pradhan.agentview.nativeapp.ui.SNACK_MS
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.ToastResult
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberShowSnack
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.ChangesScreen
import no.pradhan.agentview.nativeapp.workspace.FilesScreen
import no.pradhan.agentview.nativeapp.workspace.SketchesScreen
import no.pradhan.agentview.nativeapp.workspace.TerminalScreen

private const val MORE = "more/"

internal fun icon(t: Tab): String = when (t) {
    Tab.Codex -> "sparkle"
    Tab.Tasks -> "checklist"
    Tab.Meetings -> "calendar"
    Tab.Sessions -> "comment-discussion"
}

internal const val RAIL_MIN_DP = 600

// Material window size class: two panes from 840dp.
private const val EXPANDED_MIN_DP = 840

fun isExpanded(widthDp: Int) = widthDp >= EXPANDED_MIN_DP

internal class Dest(
    val label: String,
    val icon: String,
    val selected: Boolean,
    // The dot on the icon, with what it says.
    val dot: Pair<DotState, String>? = null,
    // The width of a pill of its own in the bar, beside the tabs.
    val alone: Dp? = null,
    // What a long press in the bar does, with what it says to TalkBack.
    val hold: Pair<String, () -> Unit>? = null,
    val onClick: () -> Unit
)

@Composable
private fun DestIcon(d: Dest) = BadgedIcon(
    badge = {
        d.dot?.let { (state, says) -> StatusDot(state, Modifier.offset(Tokens.sp4, -Tokens.sp4), says) }
    }
) { AvIcon(d.icon, null, Tokens.iconLg) }

@Composable
private fun DestLabel(d: Dest) = Text(
    d.label,
    style = Type.label.copy(fontWeight = if (d.selected) FontWeight.Medium else FontWeight.Normal),
    color = Color.Unspecified
)

@Composable
private fun AppEffects(hub: Hub, snack: ToastState) {
    val notice by hub.notice.collectAsStateWithLifecycle()
    val show = rememberShowSnack(snack)
    LaunchedEffect(notice) {
        notice?.let {
            show(it, null, SNACK_MS)
            hub.notice.compareAndSet(it, null)
        }
    }
    LaunchedEffect(Unit) {
        hub.undoable.collectLatest { u ->
            val action = if (u.undo != null) u.action else null
            if (show(u.text, action, u.ms) == ToastResult.ActionPerformed) u.undo?.invoke()
        }
    }
    LaunchedEffect(Unit) {
        hub.shell.spec.filterNotNull().collect {
            hub.go(Place(SPEC_ROUTE, it.path, it.chat))
            hub.shell.spec.value = null
        }
    }
    UndoQuestion(hub)
    FollowLinks(hub)
}

@Composable
private fun UndoQuestion(hub: Hub) {
    val ask by hub.undoAsk.collectAsStateWithLifecycle()
    ask?.let {
        // Closed first, as what runs may ask again.
        val close = { hub.undoAsk.compareAndSet(it, null) }
        ConfirmDialog(it.title, it.detail, it.action, it.run, danger = false) { close() }
    }
}

@Composable
private fun FollowLinks(hub: Hub) {
    val link by hub.link.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        val l = link ?: return@LaunchedEffect
        l.chat?.let(hub::open)
        if (l.page == "sketches") l.slug?.let { hub.sketchSlug.value = it }
        if (l.page == "finance") hub.financeLink.value = l
        l.term?.let { hub.termId.value = it }
        if (l.action == Shortcut.NEW_CHAT) hub.openNew()
        taskOf(l)?.let { hub.shell.openTask.value = it }
        openSheets(hub.shell, l)
        placeFor(l, hub.chatPlace(hub.store.wanted, l.transcript))?.let { to ->
            hub.move { if (l.starts) it.start(to) else it.go(to) }
        }
        hub.link.value = null
    }
}

// The sheets a link opens over the thread.
private fun openSheets(shell: ShellState, l: DeepLink) {
    if (l.view == "brief") shell.openBrief.value = true
    if (l.action == Shortcut.ADD_TASK) shell.addTask.value = true
}

// A row of the menu or of Tools.
private fun Hub.openPage(route: String) {
    track(featureOf(route))
    if (route == STATUS) shell.status.value = true else go(Place(route))
}

@Composable
private fun rememberOfflineBanner(connected: Boolean): OfflineState {
    var banner by remember { mutableStateOf(OfflineState.Hidden) }
    LaunchedEffect(connected) {
        if (connected) {
            banner = offlineBanner(banner, OfflineEvent.Up)
            return@LaunchedEffect
        }
        banner = offlineBanner(banner, OfflineEvent.Down)
        delay(OFFLINE_DELAY_MS)
        banner = offlineBanner(banner, OfflineEvent.Elapsed)
    }
    return banner
}

@Composable
private fun rememberDests(hub: Hub, shown: Tab?, onMacs: () -> Unit): List<Dest> {
    val counts by hub.counts.collectAsStateWithLifecycle()
    return Tab.entries.map { t ->
        val waits = (DotState.Needs to "Needs you").takeIf { t == Tab.Sessions && counts.waiting > 0 }
        val sessions = t == Tab.Sessions
        val hold = ("Switch Mac" to onMacs).takeIf { sessions }
        Dest(t.label, icon(t), t == shown, waits, Tokens.barAlone.takeIf { sessions }, hold) {
            hub.track("tab:${t.name.lowercase()}")
            hub.move { it.tap(t) }
        }
    }
}

// Mordin, Tasks and Meetings share one pill; what is `alone` has its own beside it.
@Composable
internal fun TabBar(dests: List<Dest>) {
    val (alone, tabs) = dests.partition { it.alone != null }
    Row(
        Modifier.fillMaxWidth().background(av.bg)
            .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets(bottom = Tokens.sp8)))
            .padding(start = Tokens.listPad, top = Tokens.sp2, end = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        BarPill(Modifier.weight(1f)) { tabs.forEach { TabItem(it, Modifier.weight(1f)) } }
        alone.forEach { d -> d.alone?.let { BarPill(Modifier.width(it)) { TabItem(d, Modifier.weight(1f)) } } }
    }
}

@Composable
private fun BarPill(modifier: Modifier, content: @Composable RowScope.() -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusPill)
    Row(
        modifier.height(Tokens.tabbarH).clip(shape).background(av.groupCard)
            .border(Tokens.hairline, av.borderCard, shape).padding(Tokens.sp2),
        content = content
    )
}

@Composable
private fun TabItem(d: Dest, modifier: Modifier) = Column(
    modifier.fillMaxHeight().clip(RoundedCornerShape(Tokens.radiusPill))
        .background(if (d.selected) av.selected else Color.Transparent)
        .semantics(mergeDescendants = true) {
            role = Role.Tab
            selected = d.selected
        }
        .combinedClickable(onLongClickLabel = d.hold?.first, onLongClick = d.hold?.second, onClick = d.onClick),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
) {
    ContentColor(if (d.selected) av.fg else av.fgMuted) {
        DestIcon(d)
        DestLabel(d)
    }
}

@Composable
private fun SideRail(dests: List<Dest>) {
    NavRail(dests.map { d -> RailItem(d.label, d.selected, d.onClick) { DestIcon(d) } })
}

// The shown place. Each keeps its state as long as Back can return to it.
@Composable
private fun ShownPlace(hub: Hub, history: History, twoPane: Boolean, back: () -> Unit, modifier: Modifier) {
    val states = rememberSaveableStateHolder()
    val kept = remember { mutableSetOf<String>() }
    LaunchedEffect(history) {
        val keys = history.places.map { it.key }.toSet()
        (kept - keys).forEach(states::removeState)
        kept.clear()
        kept += keys
        hub.shell.pages.keep(keys)
    }
    val at = history.top
    Box(modifier) {
        if (showsChat(at.route, twoPane)) {
            ChatPanes(hub, history, twoPane, states, back)
        } else {
            val tell = remember(at.key) { { text: () -> PageText -> hub.shell.pages.tell(at.key, text) } }
            CompositionLocalProvider(LocalTellPage provides tell) {
                states.SaveableStateProvider(at.key) { PlaceScreen(hub, at, back) }
            }
        }
    }
}

private val OVER_CHAT =
    setOf(
        WORK_ROUTE,
        PIECE_ROUTE,
        CHANGES_ROUTE,
        FINDINGS_ROUTE,
        SAVED_ROUTE,
        SPEC_ROUTE,
        DESIGN_ROUTE,
        WAITING_ROUTE
    )

// A page that belongs to a chat.
@Composable
private fun OverChat(hub: Hub, at: Place, back: () -> Unit) = when (at.route) {
    WORK_ROUTE -> AllWorkPage(hub, at.id, back)
    PIECE_ROUTE -> PiecePage(hub, at.chat, at.id, back)
    CHANGES_ROUTE -> ChangesPage(hub, at.chat, at.id, back)
    FINDINGS_ROUTE -> FindingsPage(hub, at.chat, at.id, back)
    SAVED_ROUTE -> SavedChatPage(hub, at.chat, at.id, back)
    SPEC_ROUTE -> SpecPage(hub, at.id, at.chat, onBack = back)
    DESIGN_ROUTE -> DesignPage(hub, at.id, onBack = back)
    else -> WaitingPage(hub, at.id, back)
}

@Composable
private fun PlaceScreen(hub: Hub, at: Place, back: () -> Unit) {
    val tab = at.tab
    val list = LIST_PAGES[at.route]
    when {
        tab == Tab.Sessions -> Sessions(hub)
        tab != null -> CodexScreen(hub, rootOf(tab))
        list != null -> CodexScreen(hub, list)
        at.route in OVER_CHAT -> OverChat(hub, at, back)
        at.route == ORIGIN_ROUTE -> Column(Modifier.fillMaxSize()) { OriginScreen(hub, onDone = back) }
        at.route == NEW_ROUTE -> ReadingWidth(NEW_ROUTE) { NewChatPage(hub, back) }
        at.route == TOOLS_ROUTE -> ReadingWidth("tools") { ToolsScreen(hub, back, hub::openPage) }
        at.route.startsWith(MORE) -> {
            val page = at.route.removePrefix(MORE)
            ReadingWidth(page) { MorePage(page, at.id, hub, back) }
        }
        else -> CodexScreen(hub, route = at.route, onBack = back)
    }
}

// A chat opened from a find goes straight to its transcript.
@Composable
private fun Sessions(hub: Hub) = SessionsScreen(
    hub,
    onOpen = { hub.go(hub.chatPlace(hub.store.wanted, transcript = hub.findRequest.value != null)) }
)

@Composable
private fun ReadingWidth(route: String, content: @Composable () -> Unit) {
    if (!cappedRoute(route)) return content()
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = Tokens.pageMax).fillMaxSize()) { content() }
    }
}

@Composable
fun App(hub: Hub) {
    val history by hub.history.collectAsStateWithLifecycle()
    val route = history.top.route
    val width = LocalConfiguration.current.screenWidthDp
    val twoPane = isExpanded(width)
    val back = { hub.goBack(twoPane) }
    // Before the pages, so what is open on one closes first.
    BackHandler(history.canGoBack, back)
    val snack = hub.shell.snack
    val notify = remember(hub) { { text: String -> hub.notify(text) } }
    val connected by hub.connected.collectAsStateWithLifecycle()
    val shared by hub.shared.collectAsStateWithLifecycle()
    AppEffects(hub, snack)
    val offline = rememberOfflineBanner(connected) == OfflineState.Shown
    LaunchedEffect(offline) { hub.shell.offline.value = offline }
    val said = saysOffline(hub, route, twoPane)
    val rail = width >= RAIL_MIN_DP
    LaunchedEffect(route, twoPane) { hub.shell.chatShows.value = showsChat(route, twoPane) }
    val navHidden by hub.shell.navHidden.collectAsStateWithLifecycle()
    val shownId by hub.store.state.select { it.shownId }
    LaunchedEffect(route, shownId) { hub.shell.reading.value = false }
    // A wide window has a chat beside Sessions, which is the place Back returns to.
    LaunchedEffect(route, twoPane, shownId) {
        if (twoPane && route == Tab.Sessions.route && shownId.isNotEmpty()) hub.go(hub.chatPlace(shownId))
    }
    var macs by remember { mutableStateOf(false) }
    val dests = rememberDests(hub, history.tab) { macs = true }
    val restart by hub.restart.collectAsStateWithLifecycle()

    AppMenu(hub, hub::openPage) {
        Box(Modifier.fillMaxSize()) {
            AppScaffold(
                snack,
                hub.shell.snackFloor,
                bottomBar = {
                    if (!rail) {
                        AnimatedVisibility(
                            visible = barShown(route, navHidden),
                            enter = slideInVertically(tween(Tokens.dur * 2)) { it } +
                                expandVertically(tween(Tokens.dur * 2)),
                            exit = slideOutVertically(tween(Tokens.dur * 2)) { it } +
                                shrinkVertically(tween(Tokens.dur * 2)),
                        ) { TabBar(dests) }
                    }
                },
            ) { pad ->
                Row(
                    Modifier.fillMaxSize().padding(
                        pad
                    ).consumeWindowInsets(pad).imePadding().windowInsetsPadding(WindowInsets.navigationBars)
                ) {
                    if (rail) SideRail(dests)
                    Column(Modifier.weight(1f).fillMaxHeight()) {
                        if (offline && !said) OfflineBanner(hub)
                        if (connected) ShellUpdateBanner(hub)
                        CompositionLocalProvider(
                            LocalNotice provides notify,
                            LocalMenuDot provides RESTART_WAITS.takeIf { restart != null },
                            LocalCodeColors provides { t, l -> codeColors(t, l) }
                        ) { ShownPlace(hub, history, twoPane, back, Modifier.weight(1f)) }
                    }
                }
            }
            VoiceHost(hub)
        }
    }

    shared?.let { ShareSheet(hub, it) }
    if (macs) MacSheet(hub) { macs = false }
    StatusHost(hub) { hub.go(Place(it)) }
    AddressHost(hub)
}

// The chat, beside Sessions in a wide window.
@Composable
private fun ChatPanes(hub: Hub, history: History, twoPane: Boolean, states: SaveableStateHolder, back: () -> Unit) {
    val shownId by hub.store.state.select { it.shownId }
    val chat = history.top.takeIf { it.route == CHAT_ROUTE } ?: Place(CHAT_ROUTE, shownId)
    Row(Modifier.fillMaxSize()) {
        if (twoPane) {
            val sessions = history.places.lastOrNull { it.tab == Tab.Sessions } ?: Place(Tab.Sessions.route)
            Box(Modifier.weight(2f).fillMaxHeight()) {
                states.SaveableStateProvider(sessions.key) { Sessions(hub) }
            }
            Box(Modifier.width(Tokens.hairline).fillMaxHeight().background(av.border))
        }
        Box(Modifier.weight(CHAT_PANE_WEIGHT).fillMaxHeight()) {
            states.SaveableStateProvider(chat.key) { ChatScreen(hub, back.takeIf { !twoPane }) }
        }
    }
}

// Tools and Sessions say it themselves, but not Sessions beside a chat. So do the thread, and a new task that waits.
@Composable
private fun saysOffline(hub: Hub, route: String, expanded: Boolean): Boolean {
    val threadSays by hub.codex.state.select(pick = ::threadSaysOffline)
    val taskSays by hub.codex.state.select(pick = ::newTaskWaits)
    val pageSays by hub.shell.pageSaysOffline.collectAsStateWithLifecycle()
    return when (route) {
        TOOLS_ROUTE -> true
        Tab.Sessions.route -> !expanded
        Tab.Codex.route -> threadSays
        Tab.Tasks.route -> taskSays
        else -> pageSays
    }
}

@Composable
private fun OfflineBanner(hub: Hub) {
    val cardRetries by hub.shell.cardRetries.collectAsStateWithLifecycle()
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = Tokens.touch
        ).background(av.warnContainer).padding(start = Tokens.listPad, end = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text("Offline. Trying to reconnect…", color = av.onWarnContainer, style = Type.subheadline)
        if (!cardRetries) Button("Retry", hub::retry, size = ButtonSize.Sm)
    }
}

@Composable
private fun ShellUpdateBanner(hub: Hub) {
    val update by hub.update.collectAsStateWithLifecycle()
    UpdateBanner(update, { hub.startUpdate() })
}

@Composable
private fun MorePage(page: String, id: String, hub: Hub, onBack: () -> Unit) = when (page) {
    "files" -> FilesScreen(hub, onBack)
    "changes" -> ChangesScreen(hub, onBack)
    "github" -> PullsScreen(hub, onBack)
    "terminal" -> TerminalScreen(hub, onBack)
    "deploy" -> DeployScreen(hub, onBack)
    "mcp" -> McpScreen(hub, onBack)
    "sketches" -> SketchesScreen(hub, id, onBack)
    "travel" -> TravelScreen(hub, onBack)
    "finance" -> FinanceScreen(hub, onBack)
    "memory" -> MemoryScreen(hub, id, onBack)
    "usage" -> UsageScreen(hub, onBack)
    else -> SettingsScreen(hub, onBack, { hub.go(Place(ORIGIN_ROUTE)) }, id)
}

private const val CHAT_PANE_WEIGHT = 3f
