package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.BuildFix
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.ComparedScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.ScreenBack
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// How far a review is, what can go back, and what a finished feature tells.
class ReviewLogicTest {
    @Serializable
    private data class Told(val features: List<List<String>>, val left: List<String>, val unchecked: List<String>)

    // A row is its mark and its word.
    @Serializable
    private data class Case(
        val name: String,
        val build: EngineBuild,
        val asks: Set<Int> = emptySet(),
        val text: String,
        val tests: List<String?>?,
        val screens: List<List<String?>>,
        val returns: List<String>,
        val problems: List<String>,
        val tried: Told?,
        val whole: Told?
    )

    private val marks = mapOf(
        Mark.Done to "done",
        Mark.Working to "working",
        Mark.Waiting to "waiting",
        Mark.NeedsYou to "needs"
    )

    private fun line(row: ReviewRow) = listOf(marks[row.mark], row.word)
    private fun told(it: Tried) = Told(it.features.map { (name, text) -> listOf(name, text) }, it.left, it.unchecked)

    // The desktop reads the same list. Each case is about the first feature of the build and its task 1.
    @Test fun theReviewOfAFeatureAndWhatItLeaves() {
        val json = File("../../shared/fixtures/build-review.json").readText()
        for (case in protocolJson.decodeFromString<List<Case>>(json)) {
            val build = case.build
            val part = build.parts[0]
            assertEquals(case.name, case.text, reviewText(build, part))
            assertEquals(case.name, case.tests, testRow(build, part, case.asks)?.let(::line))
            assertEquals(case.name, case.screens, screenRows(build, part).map(::line))
            assertEquals(case.name, case.returns, returnable(build, 1).map { it.id })
            assertEquals(case.name, case.problems, problemsOf(build, part).map(::problemTitle))
            assertEquals(case.name, case.tried, triedOf(build, part)?.let(::told))
            assertEquals(case.name, case.whole, triedOf(build, null)?.let(::told))
        }
    }

    // Until the build has the fix in its list, and after, the task's own agent is the one that fixes it.
    @Test fun aFixIsOnThePageOfItsTask() {
        val build = EngineBuild(
            "b",
            state = "running",
            parts = listOf(BuildPart("a", "A", state = "running", tasks = listOf(1, 2), screens = listOf("s"))),
            tasks = listOf(BuildTask(1, "One", "done"), BuildTask(2, "Fix", "done", fix = BuildFix(1))),
            screens = listOf(BuildScreen("s", "S", tasks = listOf(1, 2), compared = ComparedScreen())),
            steps = listOf(
                BuildStep(1001, "check", "a", state = "done", result = "passed"),
                BuildStep(1002, "review", "a", state = "running")
            )
        )
        val back = build.copy(screens = listOf(build.screens[0].copy(back = ScreenBack("Lower"))))
        assertEquals("Fixing", workRow(back, 1, emptySet())?.word)
        val over = back.copy(state = "done")
        assertEquals("Waiting has no word once the build ended", null, workRow(over, 1, emptySet())?.word)
        val fixing = build.copy(tasks = listOf(build.tasks[0], build.tasks[1].copy(state = "building")))
        assertEquals(listOf(2, 1), listOf(agentAt(fixing, 1), homeOf(fixing, 2)))
        assertEquals(listOf(1, 1002), listOf(agentAt(build, 1), agentAt(build, 1001)))
    }
}
