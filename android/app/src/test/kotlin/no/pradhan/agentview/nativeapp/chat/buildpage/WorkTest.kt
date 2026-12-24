package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.net.BuildTranscript
import no.pradhan.agentview.nativeapp.net.BuildTry
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.EngineBuild
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The page of a task, and how the pages of its transcript fit together.
class WorkTest {
    private val build = EngineBuild("b", "Refunds", "running")

    @Test fun aTaskIsNotStartedOverWhileItsWorkIsMerged() {
        fun can(state: String, vararg tries: BuildTry) =
            canStartOver(build, Work(4, false, state, tries = tries.toList()))
        assertTrue(can("building", BuildTry(1, 1)))
        assertFalse(can("merging", BuildTry(1, 1)))
        assertFalse(can("done", BuildTry(1, 1, 2, "done")))
        assertFalse(can("waiting"))
    }

    // A spec by hand can have several lines, as a list or not.
    @Test fun everyLineOfDoneWhenIsACheck() {
        assertEquals(listOf("Both menus match", "One Mac"), checksOf("- Both menus match\n\nOne Mac\n"))
        assertTrue(checksOf("").isEmpty())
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
