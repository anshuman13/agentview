package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.BuildTranscript
import no.pradhan.agentview.nativeapp.net.BuildTry
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.RealScreen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// What is new on the page of a running build, and how the pages of a task's transcript fit together.
class RunningLogicTest {
    private fun done(n: Int, end: Long, works: String? = null) =
        BuildTask(n, "Task $n", "done", works = works, tries = listOf(BuildTry(1, 1, end, "done")))

    private val build = EngineBuild(
        "b",
        "Refunds",
        "running",
        parts = listOf(
            BuildPart("button", "Button", done = 2, tasks = listOf(1, 2)),
            BuildPart("form", "Form", done = 1, tasks = listOf(3, 4)),
            BuildPart("list", "List", done = 0, tasks = listOf(5)),
            BuildPart("old", "Old", done = 1, tasks = listOf(6))
        ),
        tasks = listOf(
            done(1, 100, "Money goes back."),
            done(2, 300, "The button shows."),
            done(3, 400),
            BuildTask(4, "Errors", "building", tries = listOf(BuildTry(1, 500))),
            BuildTask(5, "Page", "waiting"),
            done(6, 50)
        ),
        screens = listOf(
            BuildScreen("a", tasks = listOf(2)),
            BuildScreen("b", tasks = listOf(2), real = RealScreen(1.0))
        )
    )

    @Test fun onlyWhatWasFinishedSinceTheLastLookIsNew() {
        val new = newSince(build, 100)
        assertEquals(listOf("form", "button"), new.map { it.part.id })
        assertEquals(listOf("The button shows."), new[1].works)
        assertEquals("b", new[1].screen?.id)
        assertEquals(listOf("Task 3"), new[0].works)
        assertTrue(newSince(build, 400).isEmpty())
    }

    @Test fun everyPartIsListedOnceUnlessItIsNewAndGoesOn() {
        fun ids(since: Long) = partGroups(build, newSince(build, since)).map { (g, parts) -> g to parts.map { it.id } }
        val going = listOf(PartGroup.Building to listOf("form"), PartGroup.Next to listOf("list"))
        assertEquals(going + (PartGroup.Done to listOf("old")), ids(100))
        assertEquals(going + (PartGroup.Done to listOf("button", "old")), ids(400))
    }

    @Test fun aTaskIsNotStartedOverWhileItsWorkIsMerged() {
        fun can(state: String, vararg tries: BuildTry) =
            canStartOver(build, Work(4, false, state, tries = tries.toList()))
        assertTrue(can("building", BuildTry(1, 1)))
        assertFalse(can("merging", BuildTry(1, 1)))
        assertFalse(can("done", BuildTry(1, 1, 2, "done")))
        assertFalse(can("waiting"))
    }

    @Test fun theNewestEventsReplaceTheirOwnAndLeaveNoGap() {
        fun page(earlier: Int, vararg ids: Int) =
            BuildTranscript(ids.map { ChatEvent("$it", "assistant", "at $earlier") }, earlier)
        val kept = page(2, 3, 4, 5)
        val joined = joinPages(kept, page(4, 5, 6))
        assertEquals(listOf("3", "4", "5", "6"), joined?.events?.map { it.id })
        assertEquals("at 4", joined?.events?.get(2)?.text)
        assertEquals(2, joined?.earlier)
        assertNull(joinPages(kept, page(7, 8, 9)))
        assertEquals(listOf("1", "2", "3", "4", "5"), withEarlier(kept, page(0, 1, 2, 3)).events.map { it.id })
    }
}
