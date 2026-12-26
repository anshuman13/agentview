package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import no.pradhan.agentview.nativeapp.app.hub.answerBuild
import no.pradhan.agentview.nativeapp.chat.composer.answeredLine
import no.pradhan.agentview.nativeapp.chat.composer.moreAfter
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildProblem
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// What is still wrong with a feature, in one line until you open it. from: names its task or feature, which opens.
private const val LEAVE = "Leave it"
private const val FIX = "Fix it"

internal fun problemKey(build: EngineBuild, problem: BuildProblem) = "${build.id} problem ${problem.id}"

@Composable
internal fun ProblemPanel(page: BuildPage, build: EngineBuild, problem: BuildProblem, more: Int, from: Boolean) {
    var shown by remember(problem.id) { mutableStateOf(false) }
    val answer = { again: Boolean ->
        val line = answeredLine(listOf(if (again) FIX else LEAVE))
        val act = BuildActs.problem(problem.id, again)
        page.hub.answerBuild(problemKey(build, problem), page.chat, build.id, line, act)
    }
    Panel(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            if (from) Source(page, build, problem)
            Text(
                problemTitle(problem),
                Modifier.semantics { heading() },
                style = Type.body.copy(fontWeight = FontWeight.Medium),
                color = av.fg
            )
            if (shown) problem.texts.forEach { Text(it, style = Type.body, color = av.fg) }
        }
        Foot(more, shown, { shown = !shown }, answer.takeIf { !page.hub.readOnly }, takesWork(build))
    }
}

// answer: null while it cannot be given.
@Composable
private fun Foot(more: Int, shown: Boolean, show: () -> Unit, answer: ((Boolean) -> Unit)?, fixes: Boolean) =
    CardFoot(moreAfter(more)) {
        Button(if (shown) "Hide" else "Show", show)
        Button(LEAVE, { answer?.invoke(false) }, enabled = answer != null)
        if (fixes) Button(FIX, { answer?.invoke(true) }, enabled = answer != null)
    }

@Composable
private fun Source(page: BuildPage, build: EngineBuild, problem: BuildProblem) {
    val task = build.tasks.firstOrNull { it.n == problem.task }
    val part = build.parts.firstOrNull { it.id == problem.feature }
    when {
        task != null -> From(plainTitle(task.text)) { page.open(Body.Task, "${task.n}") }
        part != null -> From(part.name) { page.open(Body.Part, part.id) }
    }
}
