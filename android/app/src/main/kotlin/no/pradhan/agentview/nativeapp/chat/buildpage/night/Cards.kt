package no.pradhan.agentview.nativeapp.chat.buildpage.night

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.answerBuild
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.CardFoot
import no.pradhan.agentview.nativeapp.chat.buildpage.From
import no.pradhan.agentview.nativeapp.chat.buildpage.ProblemPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.QuestionPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.moreAfter
import no.pradhan.agentview.nativeapp.chat.buildpage.problemKey
import no.pradhan.agentview.nativeapp.chat.composer.answeredLine
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private const val OUT = "Leave it out"

// One of them at a time. from: each names what it is about, which opens.
@Composable
internal fun Cards(page: BuildPage, build: EngineBuild, all: Waiting, from: Boolean = false) {
    val held = { key: String -> page.hub.answers.of(key) != null }
    val keys = all.missing.flatMap { keysOf(build, it) }.distinct() + all.problems.map { problemKey(build, it) }
    val open = all.missing.filter { keysOf(build, it).none(held) }
    val problems = all.problems.filterNot { held(problemKey(build, it)) }
    val later = open.size + problems.size
    val missing = open.firstOrNull()
    val problem = problems.firstOrNull()
    QuestionPanel(page, build, all.asks, later, from, given = keys.filter(held)) {
        when {
            missing != null -> Rests(missing.name) { NotBuiltPanel(page, build, missing, later - 1, from) }
            problem != null -> Rests(problem.id) { ProblemPanel(page, build, problem, later - 1, from) }
        }
    }
}

// What the answer to a card is held under. Build the rest answers all of them.
private fun outKey(build: EngineBuild, missing: Missing) = "${build.id} out ${missing.feature} ${missing.task}"

private fun restKey(build: EngineBuild) = "${build.id} rest"

private fun keysOf(build: EngineBuild, missing: Missing) =
    listOfNotNull(outKey(build, missing), missing.again?.let { restKey(build) })

@Composable
private fun NotBuiltPanel(page: BuildPage, build: EngineBuild, missing: Missing, more: Int, from: Boolean) {
    val tell = { key: String, label: String, act: JsonObject ->
        page.hub.answerBuild(key, page.chat, build.id, answeredLine(listOf(label)), act)
    }
    val out = { leaveOut(missing)?.let { tell(outKey(build, missing), OUT, it) } }
    val again = { missing.again?.let { tell(restKey(build), it, BuildActs.buildRest()) } }
    Panel(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            if (from && missing.feature != null) From(missing.name) { page.open(Body.Part, missing.feature) }
            Text(
                missing.title,
                Modifier.semantics { heading() },
                style = Type.body.copy(fontWeight = FontWeight.Medium),
                color = av.fg
            )
            Text(missing.text, style = Type.body, color = av.fg)
        }
        if (missing.out || missing.again != null) {
            NotBuiltFoot(missing, more, !page.hub.readOnly, { out() }, { again() })
        }
    }
}

@Composable
private fun NotBuiltFoot(missing: Missing, more: Int, enabled: Boolean, onOut: () -> Unit, onAgain: () -> Unit) =
    CardFoot(moreAfter(more)) {
        if (missing.out) Button(OUT, onOut, enabled = enabled)
        if (missing.again != null) {
            Button(missing.again, onAgain, variant = ButtonVariant.Filled, enabled = enabled)
        }
    }

private fun leaveOut(missing: Missing): JsonObject? =
    missing.feature?.let(BuildActs::leaveOut) ?: missing.task?.let(BuildActs::setAside)
