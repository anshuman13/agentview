package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.net.ChatEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Mirrors web chat/transcript/rows/subChatsLogic.test.ts.
class SubChatsLogicTest {
    private val md = "Goal: x\n\n## Requirements\n\n- [ ] not a task\n\n## Tasks\n\n- [x] Add the store\n" +
        "- [~] Wire it up (blocked)\n- [ ] Write docs\n\n## After\n- [ ] no"

    @Test fun titleIsTheFirstPromptWithoutMentions() {
        assertEquals("fix the header", subChatTitle("fix @web/src/a.ts the\n  header  @b"))
        assertEquals("Untitled", subChatTitle(""))
    }

    @Test fun specTasksReadsOnlyTheTasksSection() {
        assertEquals(listOf("Add the store", "Wire it up (blocked)", "Write docs"), specTasks(md))
    }

    @Test fun foldKeepsTheLastFive() {
        val rows = listOf(1, 2, 3, 4, 5, 6, 7)
        assertEquals(Folded(listOf(3, 4, 5, 6, 7), 2), foldRows(rows, false))
        assertEquals(Folded(rows, 0), foldRows(rows, true))
        assertEquals(Folded(listOf(1, 2), 0), foldRows(listOf(1, 2), false))
    }

    // web chat/transcript/window.test.ts hitBeforeLoaded
    @Test fun hitBeforeLoadedComparesTheFirstEventTime() {
        val events =
            listOf(ChatEvent("u1", "user", "phone install", at = 100), ChatEvent("a1", "assistant", "done", at = 110))
        assertTrue(hitBeforeLoaded(events, "phone", 50))
        assertFalse(hitBeforeLoaded(events, "phone", 100))
        assertTrue(hitBeforeLoaded(emptyList(), "phone", 100))
        assertFalse(hitBeforeLoaded(events, "phone", null))
        assertTrue(hitBeforeLoaded(events, "deploy", null))
    }
}
