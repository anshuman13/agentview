package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.net.BuildEnd
import no.pradhan.agentview.nativeapp.net.BuildFix
import no.pradhan.agentview.nativeapp.net.BuildFull
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildProblem
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.ComparedScreen
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.EndPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.LeftOver
import no.pradhan.agentview.nativeapp.net.ScreenBack
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// How far a review is, what can go back, and what a finished feature tells.
class ReviewLogicTest {
    private val part = BuildPart("a", "A", state = "running", tasks = listOf(1, 2), screens = listOf("s", "t"))
    private val fine = ComparedScreen()
    private val differs = ComparedScreen(listOf(DesignDifference(state = "filled", text = "Lower")))
    private val build = EngineBuild(
        "b",
        state = "running",
        check = "test",
        parts = listOf(part, BuildPart("c", "C")),
        tasks = listOf(BuildTask(1, "One", "done"), BuildTask(2, "Fix", "done", fix = BuildFix(1))),
        screens = listOf(BuildScreen("s", "S", tasks = listOf(1, 2), compared = fine), BuildScreen("t", "T")),
        steps = listOf(
            BuildStep(1001, "check", "a", state = "done", result = "passed"),
            BuildStep(1002, "review", "a", state = "running")
        )
    )
    private val done = build.copy(state = "done", parts = listOf(part.copy(state = "done")))

    private fun words(b: EngineBuild) = screenRows(b, part).map { it.word }
    private fun EngineBuild.with(s: BuildScreen) = copy(screens = listOf(s))

    @Test fun theReviewLooksAtWhatItHasNotSeen() {
        assertEquals(listOf(null, "Looking"), words(build))
        assertEquals(listOf(null, null), words(build.copy(steps = build.steps.take(1))))
        assertEquals(listOf("Sent back"), words(build.with(BuildScreen("s", back = ScreenBack()))))
        assertEquals(listOf("Not fixed"), words(build.with(BuildScreen("s", compared = differs))))
        assertEquals(listOf(null), words(build.with(BuildScreen("s", compared = differs, accepted = true))))
    }

    @Test fun aFailedCheckIsNotDone() {
        fun test(result: String) =
            testRow(build.copy(steps = listOf(build.steps[0].copy(result = result))), part, emptySet())!!
        assertEquals(Mark.Done, test("passed").mark)
        assertEquals("Failed", test("failed").word)
        assertEquals("Not run", test("none").word)
        assertNull(testRow(build.copy(check = null, steps = emptyList()), part, emptySet()))
    }

    @Test fun aBuiltScreenCanGoBackOnceItsTaskIsDone() {
        fun ids(b: EngineBuild) = returnable(b, 1).map { it.id }
        assertEquals(listOf("s"), ids(done))
        assertEquals(emptyList<String>(), ids(done.copy(full = BuildFull())))
        assertEquals(emptyList<String>(), ids(done.copy(state = "stopped")))
        assertEquals(emptyList<String>(), ids(done.copy(problems = listOf(BuildProblem("screen-s", task = 1)))))
        assertEquals(emptyList<String>(), ids(done.with(done.screens[0].copy(back = ScreenBack(task = 2)))))
    }

    // Until the build has the fix in its list, and after, the task's own agent is the one that fixes it.
    @Test fun aFixIsOnThePageOfItsTask() {
        val back = done.with(done.screens[0].copy(back = ScreenBack("Lower")))
        assertEquals("Waiting has no word once the build ended", null, workRow(back, 1, emptySet())?.word)
        assertEquals("Fixing", workRow(back.copy(state = "running"), 1, emptySet())?.word)
        val fixing = build.copy(tasks = listOf(build.tasks[0], build.tasks[1].copy(state = "building")))
        assertEquals(listOf(2, 1), listOf(agentAt(fixing, 1), homeOf(fixing, 2)))
        assertEquals(listOf(1, 1002), listOf(agentAt(build, 1), agentAt(build, 1001)))
    }

    @Test fun whatIsLeftForYouIsNotLost() {
        val left = listOf(LeftOver("Install it"), LeftOver("One", task = 1))
        val end = BuildEnd(listOf(EndPart("a", "It moves", "Open a chat")), left)
        val tried = triedOf(done.copy(result = end), null)
        assertEquals(Tried(listOf("A" to "It moves\n\nOpen a chat"), listOf("Install it"), emptyList()), tried)
        assertNull(triedOf(build, null))
        assertNull(triedOf(build, part))
        val works = part.copy(state = "done", works = listOf("You can move it"))
        assertEquals(listOf("A" to "You can move it"), triedOf(build, works)?.features)
    }

    @Test fun oneSmallThingWasNotTried() {
        fun title(serious: Boolean, vararg texts: String) =
            problemTitle(BuildProblem(texts = texts.toList(), serious = serious))
        assertEquals("One thing could not be fixed", title(true, "a"))
        assertEquals("2 things could not be fixed", title(true, "a", "b"))
        assertEquals("One small thing is not fixed", title(false, "a"))
    }
}
