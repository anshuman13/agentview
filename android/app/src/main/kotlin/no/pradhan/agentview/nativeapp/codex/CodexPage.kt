package no.pradhan.agentview.nativeapp.codex

import androidx.compose.runtime.saveable.Saver
import no.pradhan.agentview.nativeapp.app.EXTRA_ROOTS
import no.pradhan.agentview.nativeapp.app.Tab

// The page a Mordin tab shows under its routes. `key` names the page in saved state, tracking and area colours.
sealed class CodexPage(val key: String) {
    data object Overview : CodexPage("overview")
    data object Tasks : CodexPage("tasks")
    data object Board : CodexPage("board")
    data object Search : CodexPage("search")

    // Meetings, Jobs or Wiki, drawn by ExtraContent.
    data class Extra(val root: String) : CodexPage(root)

    companion object {
        fun of(key: String): CodexPage = when {
            key in EXTRA_ROOTS -> Extra(key)
            else -> listOf(Tasks, Board, Search).firstOrNull { it.key == key } ?: Overview
        }
    }
}

// The page a tab opens on; the other pages open over the tab they were opened from.
fun rootOf(tab: Tab): CodexPage = when (tab) {
    Tab.Tasks -> CodexPage.Tasks
    Tab.Meetings -> CodexPage.Extra("meetings")
    else -> CodexPage.Overview
}

val CODEX_TABS = listOf(Tab.Codex, Tab.Tasks, Tab.Meetings)

fun tabOf(page: CodexPage): Tab? = CODEX_TABS.firstOrNull { rootOf(it) == page }

// What the header's buttons ask of the page under them, which shows it and then clears it.
enum class PageAsk { NewRoutine, NewPage, ProposeClaim, Notes, AskLibrary }

val CodexPageSaver = Saver<CodexPage, String>({ it.key }, CodexPage::of)
