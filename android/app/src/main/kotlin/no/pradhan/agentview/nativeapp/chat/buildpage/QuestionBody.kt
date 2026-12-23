package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.answerAct
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NeedsAnswer
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WorkArc
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.disabledRow
import no.pradhan.agentview.nativeapp.ui.plural

// A result as short as a price stands at the end of its answer, unless large text needs the width.
private const val SHORT_RESULT = 12
private const val LARGE_TEXT = 1.3f

// A task can ask again with other words.
private fun asked(build: EngineBuild, q: Question) = "${build.id} ${q.id} ${q.needs.text}"

// Screen 7: a question with the result of each answer. A tap on one sends it.
@Composable
internal fun QuestionBody(page: BuildPage, build: EngineBuild, question: Question, modifier: Modifier = Modifier) =
    key(asked(build, question)) {
        Column(modifier.verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp8)) {
            Column(Modifier.padding(horizontal = Tokens.listPad)) {
                Asked(question)
                Answers(page, build, question)
            }
            Spacer(Modifier.height(Tokens.sp12))
            OtherTasks(page, build, question)
        }
    }

@Composable
private fun Asked(question: Question) = Column {
    val needs = question.needs
    Text(question.title, Modifier.padding(top = Tokens.sp6), style = Type.meta, color = av.fgMuted)
    Text(
        needs.text,
        Modifier.padding(top = Tokens.sp2, bottom = Tokens.sp4).semantics { heading() },
        style = Type.title,
        color = av.fg
    )
    if (!needs.example.isNullOrEmpty()) Text(needs.example, style = Type.meta, color = av.fgMuted)
}

@Composable
private fun Answers(page: BuildPage, build: EngineBuild, question: Question) {
    // Stays set once it is sent, until the build has it and the question goes.
    var sent by remember { mutableStateOf<NeedsAnswer?>(null) }
    val answers = question.needs.answers
    val beside = LocalDensity.current.fontScale < LARGE_TEXT && answers.all { it.result.length <= SHORT_RESULT }
    Column(Modifier.padding(top = Tokens.sp8), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        for (answer in answers) {
            val send = {
                answerAct(build, question, answer)?.let { act ->
                    sent = answer
                    page.tellBuild(act) { taken -> if (!taken) sent = null }
                }
                Unit
            }
            AnswerBox(answer, beside, sent == answer, send.takeIf { sent == null && !page.hub.readOnly })
        }
    }
}

@Composable
private fun AnswerBox(answer: NeedsAnswer, beside: Boolean, sending: Boolean, onPick: (() -> Unit)?) {
    val shape = RoundedCornerShape(Tokens.radiusSheet)
    Row(
        Modifier.fillMaxWidth().then(if (onPick == null && !sending) Modifier.disabledRow() else Modifier)
            .clip(shape).border(BorderStroke(Tokens.hairline, av.borderStrong), shape)
            .clickable(enabled = onPick != null, role = Role.Button) { onPick?.invoke() }
            .heightIn(min = Tokens.rowOne).padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(answer.text, style = Type.body.copy(fontWeight = FontWeight.SemiBold), color = av.fg)
            if (!beside && answer.result.isNotEmpty()) Text(answer.result, style = Type.meta, color = av.fgMuted)
        }
        if (sending) {
            WorkArc()
        } else if (beside) {
            Text(answer.result, style = Type.title, color = av.fg)
        }
    }
}

@Composable
private fun OtherTasks(page: BuildPage, build: EngineBuild, question: Question) = Column {
    val others = build.running.count { it != question.n }
    Hairline()
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).clickable { page.open(Body.Running) }
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        val goOn = when (others) {
            0 -> "No other task runs now"
            1 -> "1 other task goes on"
            else -> "${plural(others, "other task")} go on"
        }
        Text(goOn, Modifier.weight(1f), style = Type.body, color = av.fg)
        Text("See the build", style = Type.meta, color = av.fgMuted)
        AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    }
}

// The check command is one of two, so its question takes no words of your own. A step of the final check takes none
// either.
@Composable
internal fun QuestionBar(page: BuildPage, build: EngineBuild, question: Question) {
    val n = question.n ?: return TalkBar(page)
    if (question.step) return StepBar(page, build, question, n)
    val hint = if (question.needs.answers.isEmpty()) "Write an answer" else "Or write an answer"
    WriteBar(page, asked(build, question), hint) { text, done -> page.tellBuild(BuildActs.answer(n, text), done) }
}

@Composable
private fun StepBar(page: BuildPage, build: EngineBuild, question: Question, n: Int) = key(asked(build, question)) {
    // A step that runs again can stop on the same words, so the buttons come back with the next read.
    var sending by remember(build) { mutableStateOf(false) }
    val enabled = !page.hub.readOnly && !sending
    val tell = { act: JsonObject ->
        sending = true
        page.tellBuild(act) { taken -> if (!taken) sending = false }
    }
    PageBar(page) {
        Button("Skip", { tell(BuildActs.setAside(n)) }, Modifier.weight(1f), enabled = enabled, fill = true)
        Button(
            AGAIN,
            { tell(BuildActs.answer(n, AGAIN)) },
            Modifier.weight(1f),
            variant = ButtonVariant.Filled,
            enabled = enabled,
            fill = true
        )
    }
}

private const val AGAIN = "Run it again"
