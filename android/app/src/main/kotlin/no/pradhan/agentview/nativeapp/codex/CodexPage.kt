package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.app.Tab

// The page a Mordin tab shows under its routes. `key` names the page in tracking and area colours.
sealed class CodexPage(val key: String) {
    data object Overview : CodexPage("overview")
    data object Tasks : CodexPage("tasks")
    data object Board : CodexPage("board")
    data object Projects : CodexPage("projects")

    // Meetings, Jobs or Wiki.
    data class Extra(val root: String) : CodexPage(root)
}

// The page a tab opens on.
fun rootOf(tab: Tab): CodexPage = when (tab) {
    Tab.Tasks -> CodexPage.Tasks
    Tab.Meetings -> CodexPage.Extra("meetings")
    else -> CodexPage.Overview
}

val CODEX_TABS = listOf(Tab.Codex, Tab.Tasks, Tab.Meetings)

fun tabOf(page: CodexPage): Tab? = CODEX_TABS.firstOrNull { rootOf(it) == page }

// What the header's buttons ask of the page under them, which shows it and then clears it.
enum class PageAsk { NewRoutine, NewPage, ProposeClaim, Notes, AskLibrary }

// What a Mordin page shows: the page or the route over it, and the key of the task that is open on it.
class CodexShown(val page: CodexPage, val route: String?, val task: String? = null)
