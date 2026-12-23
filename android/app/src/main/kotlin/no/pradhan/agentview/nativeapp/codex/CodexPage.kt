package no.pradhan.agentview.nativeapp.codex

import androidx.compose.runtime.saveable.Saver
import no.pradhan.agentview.nativeapp.app.EXTRA_ROOTS

// The page the Mordin tab shows under its routes. `key` names the page in saved state, tracking and area colours.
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

// What the header's buttons ask of the page under them, which shows it and then clears it.
enum class PageAsk { NewRoutine, NewPage, ProposeClaim, Notes, AskLibrary }

val CodexPageSaver = Saver<CodexPage, String>({ it.key }, CodexPage::of)
