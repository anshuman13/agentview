package no.pradhan.agentview.nativeapp.app

enum class Tab(val route: String, val label: String) {
    Codex("assistant", "Codex"),
    Chat("chat", "Chat"),
    Sessions("sessions", "Sessions"),
}

class MoreItem(val route: String, val label: String, val icon: String)

// The More sheet: what is opened most, then the workspace tools, then the rest under Other. A tool is hidden and
// counted as "more:<route>", a page as "page:<route>" (FeatureUseLogic.kt).
val MORE_MAIN = listOf(
    MoreItem("settings", "Settings", "settings-gear"),
    MoreItem("memory", "Memory", "lightbulb"),
    MoreItem("usage", "Usage", "graph"),
    MoreItem("finance", "Finance", "graph-line"),
    MoreItem("mcp", "MCP servers", "plug"),
)
val MORE_TOOLS = listOf(
    MoreItem("files", "Files", "files"),
    MoreItem("terminal", "Terminal", "terminal"),
    MoreItem("changes", "Source control", "source-control"),
    MoreItem("github", "Pull requests", "git-pull-request"),
)
val MORE_OTHER = listOf(
    MoreItem("travel", "Travel", "briefcase"),
    MoreItem("sketches", "Sketches", "paintcan"),
    MoreItem("deploy", "Deploy", "rocket"),
)

// The pages the shell keeps to a reading width; Codex caps its own content so its Add task button stays at the screen
// edge.
private val CAPPED_ROUTES = setOf("settings", "mcp", "github", "deploy", "travel", "finance", "usage", "memory")

fun cappedRoute(route: String) = route in CAPPED_ROUTES

private val TOOL_ROUTES = MORE_TOOLS.map { it.route }.toSet()

fun featureOf(route: String) = if (route in TOOL_ROUTES) "more:$route" else "page:$route"

fun shownMore(items: List<MoreItem>, deploy: Boolean, hidden: Collection<String>) = items.filter {
    (it.route != "deploy" || deploy) && shownFeature(featureOf(it.route), hidden)
}

// The pages with a transcript: the Chat tab, and Sessions where a wide screen has both.
fun showsChat(route: String?, twoPane: Boolean) = route == Tab.Chat.route || (twoPane && route == Tab.Sessions.route)

fun routeFor(link: DeepLink): String? = when {
    link.codexRoute?.let(::isMemoryRoute) == true -> "more/memory"
    link.action == Shortcut.ADD_TASK || link.codexRoute != null -> Tab.Codex.route
    link.action == Shortcut.NEW_CHAT -> Tab.Chat.route
    link.chat != null || link.session != null -> Tab.Chat.route
    link.page != null -> "more/${link.page}"
    else -> when (link.view) {
        "assistant" -> Tab.Codex.route
        "agents" -> Tab.Chat.route
        "chats", "sessions" -> Tab.Sessions.route
        "explorer" -> "more/files"
        "changes", "github" -> "more/${link.view}"
        else -> null
    }
}
