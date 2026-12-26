package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.composer.DiffView
import no.pradhan.agentview.nativeapp.chat.running.stepNow
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.workspace.langOf

// What you said to a step: that you denied it, or your answers to its questions. Both stay in sight, outside the folds.
// The desktop's `chat/transcript/answered.rs` runs the same cases (shared/fixtures/answered.json).
private val YOU_DENIED = listOf("The user doesn't want to proceed", "User denied this action", "The user declined")
private val ASKS = setOf("AskUserQuestion", "ExitPlanMode")
private val SPACES = Regex("\\s+")

// "You denied bun add text-sender", or null for a step you did not deny.
fun deniedWords(use: ChatEvent, result: ChatEvent?, cwd: String): String? {
    val said = result?.takeIf { it.isError && use.name !in ASKS }?.text?.trim().orEmpty()
    if (YOU_DENIED.none { said.startsWith(it) }) return null
    val what = use.input.s("command").takeIf { use.name == "Bash" && it.isNotBlank() }
        ?: stepNow(use, cwd).replaceFirstChar { it.lowercase() }
    return "You denied ${what.trim().replace(SPACES, " ")}"
}

data class Answered(val question: String, val answer: String)

// The questions of a step with your answers, read from `"question"="answer"` in its result, which has them in any
// order.
fun answersOf(use: ChatEvent, result: ChatEvent?): List<Answered> {
    if (use.name != "AskUserQuestion" || result == null || result.isError) return emptyList()
    val text = result.text
    val questions = (use.input["questions"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.s("question") }
    val found = questions.map { it to text.indexOf("\"$it\"=\"") }.filter { (q, at) -> q.isNotEmpty() && at >= 0 }
    return found.map { (question, at) ->
        val next = found.map { it.second }.filter { it > at }.minOrNull() ?: text.length
        val rest = text.substring(at + question.length + "\"\"=\"".length, next)
        val end = ENDS.map { rest.indexOf(it) }.filter { it >= 0 }.minOrNull() ?: rest.lastIndexOf('"')
        Answered(question, if (end < 0) rest else rest.substring(0, end))
    }
}

private val ENDS = listOf("\" selected preview:", "\" user notes:", "\". You can now")

@Composable
internal fun DeniedRow(it: Item.Step, words: String, outputs: StepOutputs) {
    var open by rememberSaveable(it.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable { open = !open }.heightIn(min = Tokens.touch),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
        ) {
            OneLine(words, Modifier.weight(1f, fill = false), style = Type.subheadline, color = palette.fgMuted)
            TileworkIcon(if (open) "chevron-down" else "chevron-right", null, Tokens.iconSm, tint = palette.fgFaint)
        }
        if (!open) return@Column
        val edits = remember(it.use) { editPairs(it.use).map { (a, b) -> lineDiff(a, b) } }
        if (edits.isEmpty()) {
            ToolDetail(it.use, it.result, outputs)
        } else {
            for (d in edits) DiffView(d, langOf(it.use.input.s("file_path")))
        }
    }
}

@Composable
internal fun YourAnswers(answers: List<Answered>) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        Modifier.fillMaxWidth().clip(
            shape
        ).background(palette.groupCard).border(Tokens.hairline, palette.borderCard, shape)
            .padding(Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        for (a in answers) {
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                Text(a.question, style = Type.subheadline, color = palette.fgMuted)
                Text(a.answer, style = Type.body, color = palette.fg)
            }
        }
    }
}
