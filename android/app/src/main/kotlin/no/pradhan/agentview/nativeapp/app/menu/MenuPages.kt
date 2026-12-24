package no.pradhan.agentview.nativeapp.app.menu

import no.pradhan.agentview.nativeapp.app.shownFeature
import no.pradhan.agentview.nativeapp.codex.CodexPage

// A page of the menu or of Tools. `route` is its place in the app's navigation, except Status, which is a sheet.
class MenuPage(val route: String, val label: String, val icon: String)

class MenuGroup(val label: String?, val pages: List<MenuPage>)

const val TOOLS_ROUTE = "more/tools"
const val FINANCE_ROUTE = "more/finance"
const val SETTINGS_ROUTE = "more/settings"
const val CHANGES_ROUTE = "more/changes"
const val PULLS_ROUTE = "more/github"
const val MCP_ROUTE = "more/mcp"
const val STATUS = "status"

private const val LISTS = "list/"

// The pages of Mordin the menu opens over the page it was opened on, by their route.
val LIST_PAGES: Map<String, CodexPage> =
    listOf(CodexPage.Extra("wiki"), CodexPage.Extra("jobs"), CodexPage.Board, CodexPage.Projects)
        .associateBy { listRoute(it.key) }

fun listRoute(key: String) = LISTS + key

fun isListRoute(route: String) = route.startsWith(LISTS)

val MENU = listOf(
    MenuGroup(
        null,
        listOf(
            MenuPage(listRoute("wiki"), "Library", "book"),
            MenuPage(listRoute("jobs"), "Routines", "history"),
            MenuPage(listRoute("board"), "Board", "project"),
            MenuPage(listRoute("projects"), "Projects", "project-empty"),
            MenuPage("more/memory", "Memory", "lightbulb"),
        )
    ),
    MenuGroup(
        "Personal",
        listOf(MenuPage(FINANCE_ROUTE, "Finance", "graph-line"), MenuPage("more/travel", "Travel", "briefcase"))
    ),
    MenuGroup(
        "Mac",
        listOf(
            MenuPage(TOOLS_ROUTE, "Tools", "tools"),
            MenuPage("more/usage", "Usage", "graph"),
            MenuPage(SETTINGS_ROUTE, "Settings", "settings-gear"),
        )
    ),
)

val TOOLS = listOf(
    MenuGroup(
        "Project",
        listOf(
            MenuPage("more/files", "Files", "files"),
            MenuPage("more/terminal", "Terminal", "terminal"),
            MenuPage(CHANGES_ROUTE, "Source control", "source-control"),
            MenuPage(PULLS_ROUTE, "Pull requests", "git-pull-request"),
        )
    ),
    MenuGroup(
        "Agents",
        listOf(
            MenuPage("more/sketches", "Sketches", "paintcan"),
            MenuPage(MCP_ROUTE, "MCP servers", "plug"),
            MenuPage("more/deploy", "Deploy", "rocket"),
        )
    ),
    MenuGroup("Mordin", listOf(MenuPage(STATUS, "Status", "pulse"))),
)

// The pages the shell draws itself, by route.
val MORE_ROUTES = (MENU + TOOLS).flatMap { it.pages }.map { it.route }.filter { it.startsWith("more/") }

private val PROJECT_ROUTES = TOOLS.first().pages.map { it.route }.toSet()

// The id a page is counted and hidden by (FeatureUseLogic.kt).
fun featureOf(route: String) = when {
    route in PROJECT_ROUTES -> route.replaceFirst('/', ':')
    isListRoute(route) -> route.replaceFirst('/', ':')
    else -> "page:${route.substringAfter('/')}"
}

// Without the hidden pages, and without Deploy where the Mac has none. A group with nothing left goes too.
fun shownGroups(groups: List<MenuGroup>, deploy: Boolean, hidden: Collection<String>) = groups.map { g ->
    MenuGroup(
        g.label,
        g.pages.filter { (it.route != "more/deploy" || deploy) && shownFeature(featureOf(it.route), hidden) }
    )
}.filter { it.pages.isNotEmpty() }
