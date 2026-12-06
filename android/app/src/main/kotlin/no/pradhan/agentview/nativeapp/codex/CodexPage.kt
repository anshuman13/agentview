package no.pradhan.agentview.nativeapp.codex

import androidx.compose.runtime.saveable.Saver
import no.pradhan.agentview.nativeapp.app.EXTRA_ROOTS

// The page the Codex tab shows under its routes. `key` names the page in saved state, tracking and area colours.
sealed class CodexPage(val key: String) {
    data object Overview : CodexPage("overview")
    data object Tasks : CodexPage("tasks")
    data object Goals : CodexPage("goals")
    data object Board : CodexPage("board")
    data object Search : CodexPage("search")

    // Meetings, Jobs or Wiki, drawn by ExtraContent.
    data class Extra(val root: String) : CodexPage(root)
    data class Tag(val name: String) : CodexPage("$TAG_PREFIX$name")

    companion object {
        private const val TAG_PREFIX = "tag:"

        fun of(key: String): CodexPage = when {
            key.startsWith(TAG_PREFIX) -> Tag(key.removePrefix(TAG_PREFIX))
            key in EXTRA_ROOTS -> Extra(key)
            else -> listOf(Tasks, Goals, Board, Search).firstOrNull { it.key == key } ?: Overview
        }
    }
}

val CodexPageSaver = Saver<CodexPage, String>({ it.key }, CodexPage::of)
