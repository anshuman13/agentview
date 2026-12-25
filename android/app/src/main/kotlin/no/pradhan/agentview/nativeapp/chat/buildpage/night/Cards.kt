package no.pradhan.agentview.nativeapp.chat.buildpage.night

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
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.CardFoot
import no.pradhan.agentview.nativeapp.chat.buildpage.From
import no.pradhan.agentview.nativeapp.chat.buildpage.ProblemPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.QuestionPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.moreAfter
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

// One of them at a time. from: each names what it is about, which opens.
@Composable
internal fun Cards(page: BuildPage, build: EngineBuild, all: Waiting, from: Boolean = false) {
    val later = all.missing.size + all.problems.size
    val missing = all.missing.firstOrNull()
    val problem = all.problems.firstOrNull()
    QuestionPanel(page, build, all.asks, later, from) {
        when {
            missing != null -> Rests(missing.name) { NotBuiltPanel(page, build, missing, later - 1, from) }
            problem != null -> Rests(problem.id) { ProblemPanel(page, build, problem, later - 1, from) }
        }
    }
}

@Composable
private fun NotBuiltPanel(page: BuildPage, build: EngineBuild, missing: Missing, more: Int, from: Boolean) {
    // Until the next read of the build.
    var sending by remember(build) { mutableStateOf(false) }
    val enabled = !sending && !page.hub.readOnly
    val tell = { act: JsonObject ->
        sending = true
        page.tellBuild(act) { taken -> if (!taken) sending = false }
    }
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
        if (missing.out || missing.again != null) NotBuiltFoot(missing, more, enabled, tell)
    }
}

@Composable
private fun NotBuiltFoot(missing: Missing, more: Int, enabled: Boolean, tell: (JsonObject) -> Unit) =
    CardFoot(moreAfter(more)) {
        if (missing.out) Button("Leave it out", { leaveOut(missing)?.let(tell) }, enabled = enabled)
        if (missing.again != null) {
            val rest = { tell(BuildActs.buildRest()) }
            Button(missing.again, rest, variant = ButtonVariant.Filled, enabled = enabled)
        }
    }

private fun leaveOut(missing: Missing): JsonObject? =
    missing.feature?.let(BuildActs::leaveOut) ?: missing.task?.let(BuildActs::setAside)
