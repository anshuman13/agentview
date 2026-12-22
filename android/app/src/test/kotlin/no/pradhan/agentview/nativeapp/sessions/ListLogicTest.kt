package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.SavedSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ListLogicTest {
    private fun saved(id: String, at: Long, builds: List<String>? = null) =
        SavedSession(id, id, "/w/shop", lastModified = at, buildMembers = builds)

    private val build = LiveChat("b", cwd = "/w/shop", pending = 1, lastActive = 9, sessionId = "b")
    private val stopped =
        LiveChat("r", cwd = "/w/shop", lastActive = 8, sessionId = "r", run = LiveRun("x", needsYou = true))
    private val live = listOf(build, stopped, LiveChat("w", cwd = "/w/shop", running = true, sessionId = "w"))
    private val ws = Workspace(
        saved = listOf(saved("parent", 5, listOf("b")), saved("old", 3), saved("pin", 2)),
        pins = listOf("pin"),
        seen = mapOf("old" to 1L)
    )
    private val byId = rowsById(ws.saved)
    private val list = SessionSections(
        waitingRows(live, ws, ""),
        pinnedRows(live, ws, ""),
        emptyList(),
        projectGroups(groupByRepo(live, ws), setOf("pin"), byId, null)
    )

    private fun rows(f: StatusFilter) =
        list.chats.filter { f.matches(it.ownState(byId, ws.seen, live)) }.map { it.heldKey }

    @Test fun chipsCountEachChatOnce() {
        assertEquals(listOf("b", "r", "pin", "parent", "old", "w"), rows(StatusFilter.All))
        // The chat that started the waiting build is not counted beside it.
        assertEquals(listOf("b", "r"), rows(StatusFilter.Needs))
        assertEquals(listOf("w"), rows(StatusFilter.Running))
        assertEquals(listOf("old"), rows(StatusFilter.Done))
    }

    @Test fun resumeHidesOnlyWhenItsChatIsTheFirstRow() {
        val first = list.first { true }
        assertTrue(ResumeChat("b", "", 9, "b", "b").isRow(first))
        assertFalse(ResumeChat("old", "", 3, null, "old").isRow(first))
        val folded = SessionSections(emptyList(), emptyList(), emptyList(), list.projects)
        assertNull(folded.first { false })
        assertTrue(ResumeChat("parent", "", 5, null, "parent").isRow(folded.first { true }))
    }
}
