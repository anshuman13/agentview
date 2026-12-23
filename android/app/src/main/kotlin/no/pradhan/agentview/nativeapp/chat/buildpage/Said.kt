package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.Card
import no.pradhan.agentview.nativeapp.ui.rememberNow

// What a build says in the conversation, such as "Refund list for staff is done": a small card that opens what it is
// about on the page.

// about: "part-list", "task-9", "check" or "end".
data class Said(val run: String, val about: String, val title: String, val at: Long)

// The server names such a line "<build>:<what it is about>:<when>".
private val BUILD_LINE = Regex("([^:]+):(part-.+|task-\\d+|check|end):(\\d+)")

fun isBuildLine(id: String) = BUILD_LINE.matches(id)

// Null for a line of no build. What comes after the first sentence is on the page.
fun said(id: String, text: String, runs: List<ChatRun>): Said? =
    BUILD_LINE.matchEntire(id)?.destructured?.let { (run, about, at) ->
        val title = wordsOf(run, text, runs)?.substringBefore(". ")?.trimEnd('.')
        title?.let { Said(run, about, it, at.toLong()) }
    }

// The text starts with the build's title, which stays when the chat has several builds.
private fun wordsOf(run: String, text: String, runs: List<ChatRun>): String? {
    val engine = runs.filter { it.engine }
    val build = engine.firstOrNull { it.id == run } ?: return null
    val start = build.title.removePrefix("Build: ") + ": "
    val alone = engine.count { it.chatId == build.chatId } == 1
    val rest = text.removePrefix(start)
    return if (alone && rest != text) rest.replaceFirstChar { it.uppercase() } else text
}

// What it opens over the page. The end and the check command are on the page itself.
fun openedBy(said: Said): List<Opened> {
    val id = said.about.substringAfter('-', "")
    return when (said.about.substringBefore('-')) {
        "part" -> listOf(Opened(Body.Part, id))
        "task" -> listOf(Opened(Body.Task, id))
        else -> emptyList()
    }
}

// Opens a line on the page under the conversation. None where no page is.
val LocalOpenSaid = staticCompositionLocalOf<((Said) -> Unit)?> { null }

@Composable
internal fun SaidByBuild(said: Said, onOpen: () -> Unit) {
    val now by rememberNow(false)
    val time = whenText(said.at, now, withTime = true, clockOnly = true).replaceFirstChar { it.uppercase() }
    Card(said.title, meta = "$time \u00b7 see it \u203a", onClick = onOpen)
}
