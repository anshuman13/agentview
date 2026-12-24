package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PHONE_APP
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.EngineBuild

// What stands on the page of a feature while it is built.

// A build with one feature opens on it.
fun onlyFeature(b: EngineBuild): BuildPart? = b.parts.singleOrNull()

enum class Mark { Waiting, Working, NeedsYou, Done }

// A row of the feature's list. word: only for what goes on, is paused, set aside or needs you.
data class WorkRow(val n: Int, val name: String, val mark: Mark, val word: String?)

private val ENDED = setOf("done", "stopped")

private fun rowOf(n: Int, name: String, state: String, asks: Boolean, word: String?) = when {
    asks || state == "blocked" -> WorkRow(n, name, Mark.NeedsYou, "Needs you")
    state == "done" -> WorkRow(n, name, Mark.Done, null)
    state == "paused" || state == "aside" -> WorkRow(n, name, Mark.Waiting, word)
    word != null -> WorkRow(n, name, Mark.Working, word)
    else -> WorkRow(n, name, Mark.Waiting, null)
}

private fun stepWord(s: BuildStep) = when (s.kind) {
    "check" -> "Testing"
    "review" -> "Reviewing"
    else -> "Running"
}

// Its tasks, then the check or review that goes on or asks. asks: the places of what waits for you.
fun workRows(b: EngineBuild, part: BuildPart, asks: Set<Int>): List<WorkRow> {
    val tasks = tasksOf(b, part).map { t ->
        rowOf(t.n, plainTitle(t.text), t.state, t.n in asks, if (t.state == "waiting") null else taskWord(t.state))
    }
    val steps = b.steps.filter { it.feature == part.id && it.state != "done" }.map { s ->
        val paused = b.state == "paused" && s.state == "running"
        val state = if (paused) "paused" else s.state
        rowOf(s.n, s.name, state, s.n in asks, if (paused) taskWord(state) else stepWord(s))
    }
    return if (b.state in ENDED) tasks else tasks + steps
}

// The screens there is a picture of, those of the phone first.
fun builtScreens(chat: String, b: EngineBuild, part: BuildPart, dark: Boolean): List<Pair<BuildScreen, Shot>> =
    b.screens.filter { it.id in part.screens }.mapNotNull { s -> buildShot(chat, b.id, s, dark)?.let { s to it } }
        .sortedBy { (s) -> s.app != PHONE_APP }

// One that is not built or drawn yet shows the screen as it was.
fun builtName(s: BuildScreen) = if (s.real == null && s.drawing == null) "${s.name} today" else s.name

// Pause or Resume on the feature's page. While it asks you something only its answer stands there.
class Hold(val label: String, val act: JsonObject)

fun holdOf(b: EngineBuild, part: BuildPart, asks: Boolean): Hold? = when {
    b.state in ENDED || part.state == "done" -> null
    part.state == "paused" -> Hold("Resume", BuildActs.resume(part.id))
    asks -> null
    else -> Hold("Pause", BuildActs.pause(part.id))
}
