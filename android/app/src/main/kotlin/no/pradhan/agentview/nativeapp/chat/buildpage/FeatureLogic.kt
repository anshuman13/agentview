package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PHONE_APP
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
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

private fun taskRow(t: BuildTask, asks: Boolean) =
    rowOf(t.n, plainTitle(t.text), t.state, asks, if (t.state == "waiting") null else taskWord(t.state))

private fun stepRow(b: EngineBuild, s: BuildStep, asks: Boolean): WorkRow {
    val paused = b.state == "paused" && s.state == "running"
    val state = if (paused) "paused" else s.state
    return rowOf(s.n, s.name, state, asks, if (paused) taskWord(state) else stepWord(s))
}

// Those that go on or ask.
private fun openSteps(b: EngineBuild, feature: String?) =
    if (b.state in ENDED) emptyList() else b.steps.filter { it.feature == feature && it.state != "done" }

// Its tasks, then the check or review that goes on or asks. asks: the places of what waits for you.
fun workRows(b: EngineBuild, part: BuildPart, asks: Set<Int>): List<WorkRow> =
    tasksOf(b, part).map { taskRow(it, it.n in asks) } + openSteps(b, part.id).map { stepRow(b, it, it.n in asks) }

// One of them, on its own page.
fun workRow(b: EngineBuild, n: Int, asks: Boolean): WorkRow? =
    b.tasks.firstOrNull { it.n == n }?.let { taskRow(it, asks) }
        ?: b.steps.firstOrNull { it.n == n }?.let { stepRow(b, it, asks) }

// The tasks a task comes after.
fun rowsBefore(b: EngineBuild, n: Int, asks: Set<Int>): List<WorkRow> {
    val after = b.tasks.firstOrNull { it.n == n }?.after.orEmpty()
    return b.tasks.filter { it.n in after }.map { taskRow(it, it.n in asks) }
}

fun tasksOf(b: EngineBuild, part: BuildPart): List<BuildTask> =
    part.tasks.mapNotNull { n -> b.tasks.firstOrNull { it.n == n } }

// The feature a task or step is of. The recap is of none.
fun featureOf(b: EngineBuild, n: Int): BuildPart? =
    b.parts.firstOrNull { n in it.tasks } ?: b.steps.firstOrNull { it.n == n }?.let { s ->
        b.parts.firstOrNull { it.id == s.feature }
    }

// A row of the build's list.
data class FeatureRow(val id: String, val name: String, val mark: Mark, val word: String?)

private fun featureRow(b: EngineBuild, part: BuildPart, asks: Set<Int>): FeatureRow {
    val rows = workRows(b, part, asks)
    val name = part.name.ifEmpty { b.title }
    // Its check or review stands last, once its tasks are over.
    val at = rows.lastOrNull { it.mark == Mark.Working && it.n >= STEP_FROM }?.word ?: "Building"
    return when {
        rows.any { it.mark == Mark.NeedsYou } -> FeatureRow(part.id, name, Mark.NeedsYou, "Needs you")
        part.state == "done" -> FeatureRow(part.id, name, Mark.Done, null)
        part.state == "paused" -> FeatureRow(part.id, name, Mark.Waiting, "Paused")
        part.state == "running" -> FeatureRow(part.id, name, Mark.Working, at)
        else -> FeatureRow(part.id, name, Mark.Waiting, null)
    }
}

// Every feature with something to build. One the build only wrote a plan for has no tasks.
fun featureRows(b: EngineBuild, asks: Set<Int>): List<FeatureRow> =
    b.parts.filter { it.tasks.isNotEmpty() }.map { featureRow(b, it, asks) }

// The steps of no feature, such as the recap at the end.
fun buildRows(b: EngineBuild, asks: Set<Int>): List<WorkRow> =
    openSteps(b, null).map { stepRow(b, it, it.n in asks) }

// The steps have the places over 1000.
private const val STEP_FROM = 1000

// The screens there is a picture of, those of the phone first.
fun builtScreens(chat: String, b: EngineBuild, own: List<BuildScreen>, dark: Boolean): List<Pair<BuildScreen, Shot>> =
    own.mapNotNull { s -> buildShot(chat, b.id, s, dark)?.let { s to it } }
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
