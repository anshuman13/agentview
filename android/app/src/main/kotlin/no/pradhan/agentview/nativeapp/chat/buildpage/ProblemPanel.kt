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

// The first thing the review could not get fixed. from: names its task or feature, which opens.
@Composable
internal fun ProblemPanel(page: BuildPage, build: EngineBuild, problems: List<BuildProblem>, from: Boolean = false) {
    val problem = problems.firstOrNull() ?: return
    // Until the next read of the build.
    var sending by remember(build) { mutableStateOf(false) }
    val answer = { again: Boolean ->
        sending = true
        page.tellBuild(BuildActs.problem(problem.id, again)) { taken -> if (!taken) sending = false }
    }
    val enabled = !sending && !page.hub.readOnly
    Panel(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            if (from) Source(page, build, problem)
            Text(
                problemTitle(problem),
                Modifier.semantics { heading() },
                style = Type.body.copy(fontWeight = FontWeight.Medium),
                color = av.fg
            )
            problem.texts.forEach { Text(it, style = Type.body, color = av.fg) }
        }
        CardFoot(problems.size - 1) {
            Button("Leave it", { answer(false) }, enabled = enabled)
            if (takesWork(build)) Button("Try again", { answer(true) }, enabled = enabled)
        }
    }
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
