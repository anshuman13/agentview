package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PHONE_APP
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildProblem
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild

// What the page of a review says, and what is left once a feature is done.

// A line of the review. task: whose page it opens.
data class ReviewRow(val name: String, val mark: Mark, val word: String? = null, val task: Int? = null)

// How the check command stands. None in a build without one.
fun testRow(b: EngineBuild, part: BuildPart, asks: Set<Int>): ReviewRow? {
    val check = stepsOf(b, part).lastOrNull { it.kind == "check" }
        ?: return b.check?.let { ReviewRow(TESTS, Mark.Waiting) }
    return when {
        check.n in asks || check.state == "blocked" -> ReviewRow(TESTS, Mark.NeedsYou, "Needs you")
        check.state != "done" && b.state == "paused" -> ReviewRow(TESTS, Mark.Waiting, "Paused")
        check.state != "done" -> ReviewRow(TESTS, Mark.Working, "Testing")
        check.result == "failed" -> ReviewRow(TESTS, Mark.Waiting, "Failed")
        check.result == "none" -> ReviewRow(TESTS, Mark.Waiting, "Not run")
        else -> ReviewRow(TESTS, Mark.Done)
    }
}

private const val TESTS = "Integration tests"

// Each screen of the feature. The review hands in all of them at its end, so while it runs it looks at each.
fun screenRows(b: EngineBuild, part: BuildPart): List<ReviewRow> {
    val step = stepsOf(b, part).lastOrNull()
    val looks = b.state == "running" && step?.kind == "review" && step.state != "done"
    return b.screens.filter { it.id in part.screens }.map { s ->
        val (mark, word) = when {
            s.back != null -> Mark.Working to "Sent back"
            s.accepted || s.compared?.differences?.isEmpty() == true -> Mark.Done to null
            s.compared != null -> Mark.Waiting to "Not fixed"
            looks -> Mark.Working to "Looking"
            else -> Mark.Waiting to null
        }
        ReviewRow(s.name, mark, word, s.tasks.firstOrNull())
    }
}

fun reviewText(b: EngineBuild, part: BuildPart): String {
    val apps = b.screens.filter { it.id in part.screens }.map { it.app }.toSet()
    val on = listOfNotNull("the Mac".takeIf { "desktop" in apps }, "the phone".takeIf { PHONE_APP in apps })
    val agent = "an agent that didn\u2019t build this"
    return listOfNotNull(
        "All tasks are built and merged.",
        "The full app is compiled once and the integration tests run.".takeIf { b.check != null },
        if (on.isEmpty()) {
            "Then $agent reads the changes and tries them."
        } else {
            "Then $agent uses the app on ${on.joinToString(" and ")}, in light and dark, and compares each screen " +
                "with its drawing."
        }
    ).joinToString(" ")
}

// Those of a feature. The page of a build with one feature has all of them.
fun problemsOf(b: EngineBuild, part: BuildPart): List<BuildProblem> =
    if (onlyFeature(b) != null) b.problems else b.problems.filter { it.feature == part.id }

fun problemTitle(p: BuildProblem): String {
    val many = p.texts.size
    val things = if (many == 1) "One thing" else "$many things"
    return if (p.serious) "$things could not be fixed" else "One small thing is not fixed"
}

// Work can go back to the build: it was not stopped, and the weekly limit leaves room.
fun takesWork(b: EngineBuild) = b.state != "stopped" && b.full == null

// The built screens of a finished task that you can send back. None while the review's own problem stands on its page.
fun returnable(b: EngineBuild, n: Int): List<BuildScreen> {
    val done = workRow(b, n, emptySet())?.mark == Mark.Done && b.tasks.any { it.n == n }
    if (!done || !takesWork(b) || b.problems.any { it.task == n }) return emptyList()
    return b.screens.filter { s ->
        s.back == null && (s.real != null || s.compared != null) && s.tasks.lastOrNull { homeOf(b, it) == it } == n
    }
}

// What Open it tells: how to try each feature, and what the build leaves for you.
data class Tried(val features: List<Pair<String, String>>, val left: List<String>, val unchecked: List<String>)

// part: the finished feature it is of, null for the whole build. Null when there is nothing to tell.
fun triedOf(b: EngineBuild, part: BuildPart?): Tried? {
    if (if (part == null) b.state != "done" else part.state != "done") return null
    val features = (part?.let(::listOf) ?: b.parts).mapNotNull { p ->
        val end = b.result?.parts?.firstOrNull { it.id == p.id }
        val says = end?.let { listOfNotNull(it.now, it.tryIt) }?.ifEmpty { null } ?: p.works
        says.joinToString("\n\n").ifEmpty { null }?.let { p.name to it }
    }
    val end = b.result?.takeIf { part == null || onlyFeature(b) != null }
    val left = end?.left.orEmpty().filter { it.task == null }
        .map { l -> listOfNotNull(l.title, l.detail?.ifEmpty { null }).joinToString(": ") }
    return Tried(features, left, end?.unchecked.orEmpty()).takeIf { features.isNotEmpty() || left.isNotEmpty() }
}
