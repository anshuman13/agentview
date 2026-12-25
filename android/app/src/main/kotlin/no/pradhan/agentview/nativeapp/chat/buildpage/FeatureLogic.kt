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
import no.pradhan.agentview.nativeapp.net.NotBuilt

// What stands on the page of a feature while it is built.

// A build with one feature opens on it.
fun onlyFeature(b: EngineBuild): BuildPart? = b.parts.singleOrNull()

// Planning: a plan the build found is made ready.
enum class Mark { Waiting, Working, Planning, NeedsYou, NotBuilt, Done }

// A row of the feature's list. word: only for what goes on, is paused, set aside, waits for its fix or needs you.
data class WorkRow(val n: Int, val name: String, val mark: Mark, val word: String?)

private val ENDED = setOf("done", "stopped")

private fun rowOf(n: Int, name: String, state: String, asks: Boolean, word: String?) = when {
    asks || state == "blocked" -> WorkRow(n, name, Mark.NeedsYou, "Needs you")
    state == "done" -> WorkRow(n, name, Mark.Done, null)
    state == "aside" -> WorkRow(n, name, Mark.NotBuilt, word)
    state == "paused" || state == "waiting" -> WorkRow(n, name, Mark.Waiting, word)
    word != null -> WorkRow(n, name, Mark.Working, word)
    else -> WorkRow(n, name, Mark.Waiting, null)
}

private fun stepWord(s: BuildStep) = when (s.kind) {
    "check" -> "Testing"
    "review" -> "Reviewing"
    LOOK -> "Looking"
    else -> "Running"
}

// The task whose row and page a fix has, else the place itself.
fun homeOf(b: EngineBuild, n: Int): Int = b.tasks.firstOrNull { it.n == n }?.fix?.task ?: n

// The screens of a task that are built again.
fun sentBack(b: EngineBuild, n: Int): List<BuildScreen> =
    b.screens.filter { s -> s.back != null && s.tasks.lastOrNull { b.taskAt(it)?.fix == null } == n }

private fun EngineBuild.taskAt(n: Int) = tasks.firstOrNull { it.n == n }

// The fix a task waits for.
private fun openFix(b: EngineBuild, n: Int) = b.tasks.lastOrNull { it.fix?.task == n && it.state != "done" }

// Whose agent works on it: that of its fix while there is one, and the review's for its check.
fun agentAt(b: EngineBuild, n: Int): Int {
    val part = reviewedAt(b, n) ?: return openFix(b, homeOf(b, n))?.n ?: n
    return stepsOf(b, part).lastOrNull { it.kind == "review" }?.n ?: n
}

private fun fixWord(state: String) = when (state) {
    in STILL -> taskWord(state)
    "waiting" -> FIX_WAITING
    else -> "Fixing"
}

private val STILL = setOf("paused", "aside")

private fun missingWord(it: NotBuilt) = when {
    it.removed -> "Removed"
    it.out -> "Left out"
    else -> "Not built"
}

private fun taskRow(b: EngineBuild, t: BuildTask, asks: Set<Int>): WorkRow {
    val name = plainTitle(t.text)
    val fix = openFix(b, t.n)
    val missing = (fix ?: t).notBuilt
    val asked = t.n in asks || fix?.n in asks
    val state = fix?.state ?: "waiting"
    return when {
        missing != null && !asked ->
            WorkRow(t.n, name, Mark.NotBuilt, if (fix != null && !missing.out) "Not fixed" else missingWord(missing))
        // Only a finished task waits for a fix of a screen that was sent back.
        fix == null && (t.state != "done" || sentBack(b, t.n).isEmpty()) ->
            rowOf(t.n, name, t.state, asked, if (t.state == "waiting") null else taskWord(t.state))
        else -> rowOf(t.n, name, state, asked, fixWord(state))
    }
}

private fun stepRow(b: EngineBuild, s: BuildStep, asks: Boolean, name: String = s.name): WorkRow {
    val paused = b.state == "paused" && s.state == "running"
    val state = if (paused) "paused" else s.state
    return rowOf(s.n, name, state, asks, if (paused) taskWord(state) else stepWord(s))
}

// The checks and reviews of a feature.
fun stepsOf(b: EngineBuild, part: BuildPart): List<BuildStep> =
    b.steps.filter { it.feature == part.id && it.kind in setOf("check", "review") }

// The feature a check or review is of.
fun reviewedAt(b: EngineBuild, n: Int): BuildPart? =
    b.steps.firstOrNull { it.n == n }?.let { s -> b.parts.firstOrNull { it.id == s.feature } }

// The check and the review of a feature are one row. It waits while something is fixed, and looks again after that.
private fun reviewRow(b: EngineBuild, part: BuildPart, asks: Set<Int>): WorkRow? {
    val step = stepsOf(b, part).lastOrNull() ?: return null
    val mends = tasksOf(b, part).any { it.fix != null && it.state !in setOf("done", "aside") }
    return when {
        step.state != "done" -> stepRow(b, step, step.n in asks, REVIEW)
        mends && b.state !in ENDED -> WorkRow(step.n, REVIEW, Mark.Waiting, null)
        else -> WorkRow(step.n, REVIEW, Mark.Done, null)
    }
}

private const val REVIEW = "Review"
private const val FIX_WAITING = "Fix waiting"

// Its tasks, then its review while that goes on or asks. asks: the places of what waits for you.
fun workRows(b: EngineBuild, part: BuildPart, asks: Set<Int>): List<WorkRow> {
    val tasks = tasksOf(b, part).filter { it.fix?.task == null }.map { taskRow(b, it, asks) }
    val review = if (b.state in ENDED) null else reviewRow(b, part, asks)?.takeIf { it.mark != Mark.Done }
    return tasks + listOfNotNull(review)
}

// One of them, on its own page.
fun workRow(b: EngineBuild, n: Int, asks: Set<Int>): WorkRow? = b.taskAt(n)?.let { taskRow(b, it, asks) }
    ?: reviewedAt(b, n)?.let { reviewRow(b, it, asks) }
    ?: b.steps.firstOrNull { it.n == n }?.let { stepRow(b, it, it.n in asks) }

// The tasks a task comes after.
fun rowsBefore(b: EngineBuild, n: Int, asks: Set<Int>): List<WorkRow> {
    val after = b.tasks.firstOrNull { it.n == n }?.after.orEmpty()
    return b.tasks.filter { it.n in after }.map { taskRow(b, it, asks) }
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

// What goes on in a feature that runs. Its check or review stands last, once its tasks are over.
private fun doing(rows: List<WorkRow>): Pair<Mark, String> {
    val review = rows.lastOrNull { it.n >= STEP_FROM }
    val step = review?.word?.takeIf { review.mark == Mark.Working }
    return when {
        step != null -> Mark.Working to step
        rows.any { it.word == "Fixing" } -> Mark.Working to "Fixing"
        // Its fix comes after what another feature builds now.
        review != null && rows.none { it.mark == Mark.Working } -> Mark.Waiting to FIX_WAITING
        else -> Mark.Working to "Building"
    }
}

private fun featureRow(b: EngineBuild, part: BuildPart, asks: Set<Int>): FeatureRow {
    val rows = workRows(b, part, asks)
    val name = part.name.ifEmpty { b.title }
    val missing = stuckOn(part, rows)
    val (mark, word) = doing(rows)
    return when {
        rows.any { it.mark == Mark.NeedsYou } -> FeatureRow(part.id, name, Mark.NeedsYou, "Needs you")
        part.state == "done" -> FeatureRow(part.id, name, Mark.Done, null)
        part.state == "paused" -> FeatureRow(part.id, name, Mark.Waiting, "Paused")
        missing != null -> FeatureRow(part.id, name, Mark.NotBuilt, missingWord(missing))
        part.state == "running" -> FeatureRow(part.id, name, mark, word)
        else -> FeatureRow(part.id, name, Mark.Waiting, null)
    }
}

// Why nothing goes on with a feature that is not all built.
private fun stuckOn(part: BuildPart, rows: List<WorkRow>) =
    part.notBuilt?.takeIf { rows.none { it.mark == Mark.Working } }

// Every feature you asked for.
fun featureRows(b: EngineBuild, asks: Set<Int>): List<FeatureRow> =
    b.parts.filter { it.tasks.isNotEmpty() && it.found == null }.map { featureRow(b, it, asks) }

// What the build found by itself. planning: the plan of the chat that is made ready now.
fun foundRows(b: EngineBuild, asks: Set<Int>, planning: String? = null): List<FeatureRow> =
    b.parts.filter { it.found != null }.map { part ->
        val plan = part.found?.plan
        when {
            plan == null -> featureRow(b, part, asks)
            part.notBuilt != null -> FeatureRow(part.id, part.name, Mark.NotBuilt, missingWord(part.notBuilt))
            plan == planning -> FeatureRow(part.id, part.name, Mark.Planning, "Planning")
            else -> FeatureRow(part.id, part.name, Mark.Waiting, "Plan ready")
        }
    }

// The kind of a search for more work.
const val LOOK = "look"

// The steps of no feature, such as the recap at the end.
fun buildRows(b: EngineBuild, asks: Set<Int>): List<WorkRow> =
    if (b.state in ENDED) {
        emptyList()
    } else {
        b.steps.filter { it.feature == null && it.kind != LOOK && it.state != "done" }
            .map { stepRow(b, it, it.n in asks) }
    }

// The search for more work, while it goes on.
fun lookRow(b: EngineBuild, asks: Set<Int>): WorkRow? =
    b.steps.lastOrNull { it.kind == LOOK && it.state != "done" }?.takeIf { b.state !in ENDED }
        ?.let { stepRow(b, it, it.n in asks, LOOKING) }

const val LOOKING = "Looking for more work"

// The steps have the places over 1000.
private const val STEP_FROM = 1000

// The screens there is a picture of, those of the phone first.
fun builtScreens(chat: String, b: EngineBuild, own: List<BuildScreen>, dark: Boolean): List<Pair<BuildScreen, Shot>> =
    own.mapNotNull { s -> buildShot(chat, b.id, s, dark)?.let { s to it } }
        .sortedBy { (s) -> s.app != PHONE_APP }

// The states its drawing can be shown in.
fun statesOf(s: BuildScreen, shot: Shot): List<String> =
    if (shot.isDrawing) s.drawing?.states.orEmpty() else emptyList()

// One that is not built or drawn yet shows the screen as it was.
fun builtName(s: BuildScreen) = if (s.real == null && s.drawing == null) "${s.name} today" else s.name

// Pause or Resume on the feature's page. While it asks you something only its answer stands there.
class Hold(val label: String, val act: JsonObject)

fun holdOf(b: EngineBuild, part: BuildPart, asks: Boolean): Hold? = when {
    b.state in ENDED || part.state == "done" -> null
    part.state == "paused" -> Hold("Resume", BuildActs.resume(part.id))
    asks || stuckOn(part, workRows(b, part, emptySet())) != null -> null
    else -> Hold("Pause", BuildActs.pause(part.id))
}
