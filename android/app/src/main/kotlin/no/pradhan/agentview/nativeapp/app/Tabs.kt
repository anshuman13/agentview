@file:Suppress("MatchingDeclarationName")

package no.pradhan.agentview.nativeapp.app

enum class Tab(val route: String, val label: String) {
    Codex("assistant", "Mordin"),
    Tasks("tasks", "Tasks"),
    Meetings("meetings", "Meetings"),
    Sessions("sessions", "Sessions"),
}

// A chat opens over the page it came from. Links and saved state from when it was a tab use the same route.
const val CHAT_ROUTE = "chat"

// The pages the shell keeps to a reading width; Mordin caps its own content so its Add task button stays at the
// screen edge.
private val CAPPED_ROUTES =
    setOf("settings", "mcp", "github", "deploy", "travel", "finance", "usage", "memory", "tools")

fun cappedRoute(route: String) = route in CAPPED_ROUTES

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
