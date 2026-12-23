package no.pradhan.agentview.nativeapp.app

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.app.hub.notify
import no.pradhan.agentview.nativeapp.app.hub.startUpdate
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.app.update.UpdateBanner
import no.pradhan.agentview.nativeapp.chat.ChatScreen
import no.pradhan.agentview.nativeapp.chat.design.DesignPage
import no.pradhan.agentview.nativeapp.chat.transcript.codeColors
import no.pradhan.agentview.nativeapp.chat.voice.VoiceHost
import no.pradhan.agentview.nativeapp.chat.work.SpecPage
import no.pradhan.agentview.nativeapp.codex.CODEX_TABS
import no.pradhan.agentview.nativeapp.codex.CodexScreen
import no.pradhan.agentview.nativeapp.codex.memory.MemoryScreen
import no.pradhan.agentview.nativeapp.finance.FinanceScreen
import no.pradhan.agentview.nativeapp.net.OFFLINE_DELAY_MS
import no.pradhan.agentview.nativeapp.net.OfflineEvent
import no.pradhan.agentview.nativeapp.net.OfflineState
import no.pradhan.agentview.nativeapp.net.offlineBanner
import no.pradhan.agentview.nativeapp.ops.AgentScreen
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
import no.pradhan.agentview.nativeapp.ui.ContentColor
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalCodeColors
import no.pradhan.agentview.nativeapp.ui.LocalNotice
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.NavRail
import no.pradhan.agentview.nativeapp.ui.RailItem
import no.pradhan.agentview.nativeapp.ui.SNACK_MS
import no.pradhan.agentview.nativeapp.ui.Sheet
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

private const val ORIGIN_ROUTE = "origin"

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

private fun isMore(route: String?) = route != null && (route.startsWith("more/") || route == ORIGIN_ROUTE)

private fun NavHostController.popAgents() {
    while (isAgent(currentDestination?.route)) if (!popBackStack()) break
}

// With `keepAgents` Back returns to the agent page the link was on.
private fun NavHostController.openMore(route: String, keepAgents: Boolean = false) {
    if (!keepAgents) popAgents()
    navigate(route) { launchSingleTop = true }
}

private fun isOverTab(route: String?) = route == CHAT_ROUTE || isAgent(route) || isMore(route)

// Drops the chat, agent and More pages on top first, so the tab shows its own screen and not the page saved with it.
private fun NavHostController.goTab(route: String) {
    while (isOverTab(currentDestination?.route)) if (!popBackStack()) break
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

// Shows the open chat over the page. A chat that is already there stays, with the one before it next on the way back.
private fun NavHostController.showChat(shell: ShellState, id: String?, outside: Boolean, twoPane: Boolean) {
    popAgents()
    val there = showsChat(currentDestination?.route, twoPane) || popBackStack(CHAT_ROUTE, inclusive = false)
    val way = when {
        outside -> ChatWay.Outside
        there -> ChatWay.Chat
        else -> ChatWay.Page
    }
    shell.chatOpened(way, id)
    if (!there) navigate(CHAT_ROUTE) { launchSingleTop = true }
}

// Back from a chat, with its button and the gesture: ChatBack.kt has the rule.
private fun NavHostController.leaveChat(hub: Hub) {
    val open = hub.store.state.value.live.map { it.id }.toSet()
    when (val to = hub.shell.chatFrom.value.back(open)) {
        is BackTo.Chat -> {
            hub.shell.chatOpened(ChatWay.Step, to.id)
            hub.places.back.value = to.id
            hub.open(to.id)
        }
        BackTo.Page -> popBackStack()
        BackTo.Sessions -> goTab(Tab.Sessions.route)
    }
}

@Composable
private fun AppEffects(hub: Hub, nav: NavHostController, snack: ToastState) {
    val notice by hub.notice.collectAsStateWithLifecycle()
    val link by hub.link.collectAsStateWithLifecycle()
    val show = rememberShowSnack(snack)
    val twoPane = isExpanded(LocalConfiguration.current.screenWidthDp)
    LaunchedEffect(notice) {
        notice?.let {
            show(it, null, SNACK_MS)
            hub.notice.compareAndSet(it, null)
        }
    }
    LaunchedEffect(Unit) {
        hub.undoable.collectLatest { u ->
            val action = if (u.undo != null) "Undo" else null
            if (show(u.text, action, u.ms) == ToastResult.ActionPerformed) u.undo?.invoke()
        }
    }
    LaunchedEffect(Unit) {
        hub.shell.spec.filterNotNull().collect {
            nav.navigate("$SPEC_ROUTE?path=${Uri.encode(it.path)}&chat=${Uri.encode(it.chat)}")
            hub.shell.spec.value = null
        }
    }
    LaunchedEffect(Unit) {
        hub.shell.design.filterNotNull().collect {
            nav.navigate("$DESIGN_ROUTE?chat=${Uri.encode(it)}") { launchSingleTop = true }
            hub.shell.design.value = null
        }
    }
    LaunchedEffect(link) {
        val l = link ?: return@LaunchedEffect
        l.chat?.let { hub.open(it) }
        if (l.page == "sketches") l.slug?.let { hub.sketchSlug.value = it }
        l.sketch?.let { hub.sketchPath.value = it }
        if (l.page == "settings") hub.shell.settingsGroup.value = settingsGroup(l.slug)
        if (l.page == "finance") hub.financeLink.value = l
        l.term?.let { hub.termId.value = it }
        if (l.action == Shortcut.NEW_CHAT) hub.newChat()
        if (l.action == Shortcut.ADD_TASK) hub.shell.addTask.value = true
        l.codexRoute?.let {
            if (isMemoryRoute(it)) {
                hub.shell.memory.value = it.substringAfter('#', "").ifEmpty { null }
            } else {
                hub.shell.codexRoute.value = it
            }
        }
        val route = routeFor(l)
        when {
            route == null -> Unit
            route.startsWith("more/") -> nav.openMore(route, keepAgents = l.sketch != null)
            route == CHAT_ROUTE -> {
                // A new chat has no id yet; its own link follows.
                val id = if (l.action == Shortcut.NEW_CHAT) null else hub.store.wanted
                nav.showChat(hub.shell, id, l.outside, twoPane)
            }
            else -> nav.goTab(route)
        }
        // Over its chat, so Back returns there.
        if (l.view == DESIGN_VIEW) hub.shell.design.value = l.chat
        hub.link.value = null
    }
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
private fun rememberDests(
    hub: Hub,
    nav: NavHostController,
    route: String?,
    more: Boolean,
    onMore: (Boolean) -> Unit
): List<Dest> {
    val counts by hub.counts.collectAsStateWithLifecycle()
    val restart by hub.restart.collectAsStateWithLifecycle()
    // The rail of a wide window stays beside a chat, which belongs to Sessions.
    val inChat = route == CHAT_ROUTE || isAgent(route)
    return Tab.entries.map { t ->
        val waits = (DotState.Needs to "Needs you").takeIf { t == Tab.Sessions && counts.waiting > 0 }
        val selected = (route == t.route || (t == Tab.Sessions && inChat)) && !more
        Dest(t.label, icon(t), selected, waits, alone = Tokens.barAlone.takeIf { t == Tab.Sessions }) {
            onMore(false)
            if (route == t.route) hub.shell.tabTop.value = t
            hub.track("tab:${t.name.lowercase()}")
            nav.goTab(t.route)
        }
    } + Dest(
        "More",
        "ellipsis",
        more || isMore(route),
        restart?.let { DotState.Warn to "Server restart waiting" },
        alone = Tokens.tabbarH
    ) {
        if (!more) hub.track("sheet:more")
        onMore(true)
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
        .clickable(onClick = d.onClick),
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

@Composable
private fun AppNavHost(hub: Hub, nav: NavHostController, twoPane: Boolean, modifier: Modifier) {
    val openAgent = { id: String -> nav.navigate("agent/${Uri.encode(id)}") }
    val openChat = {
        hub.shell.chatOpened(ChatWay.Page, hub.store.wanted)
        nav.navigate(CHAT_ROUTE) { launchSingleTop = true }
    }
    NavHost(nav, startDestination = Tab.Codex.route, modifier = modifier) {
        CODEX_TABS.forEach { t ->
            composable(t.route) { CodexScreen(hub, t) { nav.goTab(it.route) } }
        }
        composable(CHAT_ROUTE) {
            if (twoPane) {
                TwoPane(hub, openAgent) { nav.openMore("more/usage") }
            } else {
                val back = { nav.leaveChat(hub) }
                BackHandler(onBack = back)
                ChatScreen(hub, openAgent, back)
            }
        }
        composable(
            Tab.Sessions.route
        ) {
            if (twoPane) {
                TwoPane(hub, openAgent) { nav.openMore("more/usage") }
            } else {
                SessionsScreen(hub, onOpen = openChat, onUsage = { nav.openMore("more/usage") })
            }
        }
        composable("agent/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
            AgentScreen(
                hub,
                e.arguments?.getString("id") ?: "",
                onBack = { nav.popBackStack() },
                onOpenAgent = openAgent,
                onStep = { id ->
                    nav.navigate("agent/${Uri.encode(id)}") { popUpTo("agent/{id}") { inclusive = true } }
                }
            )
        }
        composable(
            "$SPEC_ROUTE?path={path}&chat={chat}",
            arguments = listOf("path", "chat").map { navArgument(it) { type = NavType.StringType } }
        ) { e ->
            SpecPage(
                hub,
                e.arguments?.getString("path").orEmpty(),
                e.arguments?.getString("chat").orEmpty(),
                onBack = { nav.popBackStack() }
            )
        }
        composable(
            "$DESIGN_ROUTE?chat={chat}",
            arguments = listOf(navArgument("chat") { type = NavType.StringType })
        ) { e -> DesignPage(hub, e.arguments?.getString("chat").orEmpty(), onBack = { nav.popBackStack() }) }
        MORE_PAGES.forEach { m ->
            composable("more/${m.route}") {
                ReadingWidth(
                    m.route
                ) {
                    MorePage(
                        m,
                        hub,
                        onBack = { nav.popBackStack() },
                        onOrigin = { nav.navigate(ORIGIN_ROUTE) { launchSingleTop = true } }
                    )
                }
            }
        }
        composable(
            ORIGIN_ROUTE
        ) { Column(Modifier.fillMaxSize()) { OriginScreen(hub, onDone = { nav.popBackStack() }) } }
    }
}

@Composable
private fun ReadingWidth(route: String, content: @Composable () -> Unit) {
    if (!cappedRoute(route)) return content()
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = Tokens.pageMax).fillMaxSize()) { content() }
    }
}

@Composable
internal fun MoreSheet(deploy: Boolean, hidden: List<String>, onDismiss: () -> Unit, go: (MoreItem) -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    val other = shownMore(MORE_OTHER, deploy, hidden)
    val settings = @Composable { IconBtn(MORE_SETTINGS.icon, MORE_SETTINGS.label, { go(MORE_SETTINGS) }) }
    Sheet(onDismiss = onDismiss, title = "More", padded = false, action = settings) {
        MoreGroup(shownMore(MORE_MAIN, deploy, hidden), go)
        MoreGroup(shownMore(MORE_TOOLS, deploy, hidden) + if (all) other else emptyList(), go)
        if (!all && other.isNotEmpty()) MoreRow("Show more", { all = true }, start = Tokens.listPad)
    }
}

@Composable
private fun MoreGroup(items: List<MoreItem>, go: (MoreItem) -> Unit) {
    if (items.isEmpty()) return
    Group {
        items.forEachIndexed { i, m ->
            if (i > 0) Hairline(lead = true)
            ListRow(
                m.label,
                leading = { AvIcon(m.icon, null, Tokens.iconMd, tint = av.fgMuted) },
                onClick = { go(m) }
            )
        }
    }
}

@Composable
fun App(hub: Hub) {
    val nav = rememberNavController()
    val snack = remember { ToastState() }
    val notify = remember(hub) { { text: String -> hub.notify(text) } }
    val connected by hub.connected.collectAsStateWithLifecycle()
    val shared by hub.shared.collectAsStateWithLifecycle()
    var more by rememberSaveable { mutableStateOf(false) }
    AppEffects(hub, nav, snack)
    // A link opens its page under the sheet, so the sheet goes.
    LaunchedEffect(Unit) { hub.link.filterNotNull().collect { more = false } }
    val banner = rememberOfflineBanner(connected)
    val route = nav.currentBackStackEntryAsState().value?.destination?.route
    val width = LocalConfiguration.current.screenWidthDp
    val rail = width >= RAIL_MIN_DP
    LaunchedEffect(route, width) { hub.shell.chatShows.value = showsChat(route, isExpanded(width)) }
    val navHidden by hub.shell.navHidden.collectAsStateWithLifecycle()
    val shownId by hub.store.state.select { it.shownId }
    LaunchedEffect(route, shownId) { hub.shell.reading.value = false }
    val dests = rememberDests(hub, nav, route, more) { more = it }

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
                    if (banner == OfflineState.Shown) OfflineBanner(onRetry = hub::retry)
                    if (connected) ShellUpdateBanner(hub)
                    CompositionLocalProvider(
                        LocalNotice provides notify,
                        LocalCodeColors provides { t, l -> codeColors(t, l) }
                    ) { AppNavHost(hub, nav, isExpanded(width), Modifier.weight(1f)) }
                }
            }
        }
        VoiceHost(hub)
    }

    shared?.let { ShareSheet(hub, it) }
    if (more) {
        MoreSheet(
            hub.deploy.collectAsStateWithLifecycle().value,
            hub.hiddenFeatures.collectAsStateWithLifecycle().value,
            { more = false }
        ) { m ->
            more = false
            hub.track(featureOf(m.route))
            nav.openMore("more/${m.route}")
        }
    }
}

@Composable
private fun TwoPane(hub: Hub, onOpenAgent: (String) -> Unit, onUsage: () -> Unit) {
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.weight(2f).fillMaxHeight()) { SessionsScreen(hub, onOpen = {}, onUsage = onUsage) }
        Box(Modifier.width(Tokens.hairline).fillMaxHeight().background(av.border))
        Box(Modifier.weight(CHAT_PANE_WEIGHT).fillMaxHeight()) { ChatScreen(hub, onOpenAgent) }
    }
}

@Composable
private fun OfflineBanner(onRetry: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(av.warnContainer).padding(start = Tokens.listPad, end = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text("Offline. Trying to reconnect…", color = av.onWarnContainer, style = Type.subheadline)
        Button("Retry", onRetry, size = ButtonSize.Sm)
    }
}

@Composable
private fun ShellUpdateBanner(hub: Hub) {
    val update by hub.update.collectAsStateWithLifecycle()
    UpdateBanner(update, { hub.startUpdate() })
}

@Composable
private fun MorePage(m: MoreItem, hub: Hub, onBack: () -> Unit, onOrigin: () -> Unit) = when (m.route) {
    "files" -> FilesScreen(hub, onBack)
    "changes" -> ChangesScreen(hub, onBack)
    "github" -> PullsScreen(hub, onBack)
    "terminal" -> TerminalScreen(hub, onBack)
    "deploy" -> DeployScreen(hub, onBack)
    "mcp" -> McpScreen(hub, onBack)
    "sketches" -> SketchesScreen(hub, onBack)
    "travel" -> TravelScreen(hub, onBack)
    "finance" -> FinanceScreen(hub, onBack)
    "memory" -> MemoryScreen(hub, onBack)
    "usage" -> UsageScreen(hub, onBack)
    else -> SettingsScreen(hub, onBack, onOrigin)
}

private const val CHAT_PANE_WEIGHT = 3f
