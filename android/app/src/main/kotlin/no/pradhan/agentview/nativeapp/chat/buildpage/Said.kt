package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Card
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberNow
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.net.ChatRun

// What a build says in the conversation, such as "Refund list for staff is done": a small card that opens what it is
// about on the page.

// about: "part-list", "task-9", "check" or "end". PLAN_READY has the slug of the plan as its run.
data class Said(val run: String, val about: String, val title: String, val at: Long)

// The server names such a line "<build>:<what it is about>:<when>".
private val BUILD_LINE = Regex("([^:]+):(part-.+|task-\\d+|check|end|plan):(\\d+)")

const val PLAN_READY = "plan"

fun isBuildLine(id: String) = BUILD_LINE.matches(id)

// Null for a line of no build or plan. What comes after the first sentence is on the page.
fun said(id: String, text: String, runs: List<ChatRun>): Said? =
    BUILD_LINE.matchEntire(id)?.destructured?.let { (run, about, at) ->
        if (about == PLAN_READY) return Said(run, about, text, at.toLong())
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
val LocalOpenSaid = staticCompositionLocalOf<SaidPage?> { null }

// plan: the slug of the plan it has.
class SaidPage(val plan: String?, val open: (Said) -> Unit)

// The plan waits for you. An older plan of the chat is only named, because the page has the newest.
@Composable
internal fun PlanReady(said: Said, on: SaidPage) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Row(
        Modifier.fillMaxWidth().clip(
            shape
        ).border(Tokens.hairline, palette.border, shape).heightIn(min = Tokens.buttonLg)
            .padding(start = Tokens.sp8, end = Tokens.sp4, top = Tokens.sp2, bottom = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically
    ) {
        TileworkIcon("checklist", null, Tokens.iconSm, tint = palette.fgMuted)
        Text(said.title, Modifier.weight(1f), style = Type.body, color = palette.fg)
        if (on.plan == said.run) Button("Read the plan", { on.open(said) }, variant = ButtonVariant.Filled)
    }
}

@Composable
internal fun SaidByBuild(said: Said, onOpen: () -> Unit) {
    val now by rememberNow(false)
    val time = whenText(said.at, now, withTime = true, clockOnly = true).replaceFirstChar { it.uppercase() }
    Card(onOpen) {
        Column(Modifier.padding(Tokens.sp6), Arrangement.spacedBy(Tokens.gapXs)) {
            Text(said.title, style = Type.body, color = palette.fg)
            Text("$time \u00b7 see it \u203a", style = Type.meta, color = palette.fgMuted)
        }
    }
}
