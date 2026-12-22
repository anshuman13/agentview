package no.pradhan.agentview.nativeapp.app

enum class Tab(val route: String, val label: String) {
    Codex("assistant", "Codex"),
    Sessions("sessions", "Sessions"),
}

// A chat opens over the page it came from. Links and saved state from when it was a tab use the same route.
const val CHAT_ROUTE = "chat"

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

// The pages with a transcript: a chat, and Sessions where a wide screen has both.
fun showsChat(route: String?, twoPane: Boolean) = route == CHAT_ROUTE || (twoPane && route == Tab.Sessions.route)

fun routeFor(link: DeepLink): String? = when {
    link.codexRoute?.let(::isMemoryRoute) == true -> "more/memory"
    link.action == Shortcut.ADD_TASK || link.codexRoute != null -> Tab.Codex.route
    link.action == Shortcut.NEW_CHAT -> CHAT_ROUTE
    link.chat != null || link.session != null -> CHAT_ROUTE
    link.page != null -> "more/${link.page}"
    else -> when (link.view) {
        "assistant" -> Tab.Codex.route
        "agents" -> CHAT_ROUTE
        "chats", "sessions" -> Tab.Sessions.route
        "explorer" -> "more/files"
        "changes", "github" -> "more/${link.view}"
        else -> null
    }
}
