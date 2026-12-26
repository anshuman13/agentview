@file:Suppress("MatchingDeclarationName")

package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.app.menu.listRoute

enum class Tab(val route: String, val label: String) {
    Codex("assistant", "Mordin"),
    Tasks("tasks", "Tasks"),
    Meetings("meetings", "Meetings"),
    Sessions("sessions", "Sessions"),
}

// A chat opens over the page it came from.
const val CHAT_ROUTE = "chat"

// The page for the server's address.
const val ORIGIN_ROUTE = "origin"

// The pages the shell keeps to a reading width; Mordin caps its own content so its Add task button stays at the
// screen edge.
private val CAPPED_ROUTES =
    setOf("settings", "mcp", "github", "deploy", "travel", "finance", "usage", "memory", "tools")

fun cappedRoute(route: String) = route in CAPPED_ROUTES

// The pages with a transcript: a chat, and Sessions where a wide screen has both.
fun showsChat(route: String?, twoPane: Boolean) = route == CHAT_ROUTE || (twoPane && route == Tab.Sessions.route)

// A route of ExtraRoutes.kt as a place. A memory has the Memory page.
fun codexPlace(route: String) =
    if (isMemoryRoute(route)) Place("more/memory", route.substringAfter('#', "")) else Place(route)

// Where a link goes, null for nowhere. `chat` is the open one.
fun placeFor(link: DeepLink, chat: Place): Place? = when {
    link.codexRoute != null -> codexPlace(link.codexRoute)
    link.row != null -> if (taskOf(link) != null) Place(Tab.Tasks.route) else Place(link.row)
    link.action == Shortcut.ADD_TASK -> HOME
    // The new chat's own link follows once it has an id. Until then an app that just started shows Sessions.
    link.action == Shortcut.NEW_CHAT -> Place(Tab.Sessions.route).takeIf { link.starts }
    link.chat != null || link.session != null -> chat
    link.page == "sketches" -> Place("more/sketches", link.sketch.orEmpty())
    link.page == "settings" -> Place("more/settings", settingsGroup(link.slug).orEmpty())
    link.page != null -> Place("more/${link.page}")
    else -> viewPlace(link.view, chat)
}

// The task a link opens over Tasks.
fun taskOf(link: DeepLink) = link.row?.takeIf { it.startsWith("task:") }?.substringAfter(':')

private fun viewPlace(view: String?, chat: Place): Place? = when (view) {
    "assistant", "brief" -> HOME
    "agents" -> chat
    "chats", "sessions" -> Place(Tab.Sessions.route)
    "tasks" -> Place(Tab.Tasks.route)
    "meetings" -> Place(Tab.Meetings.route)
    "routines" -> Place(listRoute("jobs"))
    "explorer" -> Place("more/files")
    "wiki", "jobs", "board", "projects" -> Place(listRoute(view))
    "changes", "github", "terminal", "tools" -> Place("more/$view")
    else -> null
}
