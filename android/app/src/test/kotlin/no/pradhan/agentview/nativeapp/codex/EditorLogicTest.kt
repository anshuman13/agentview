package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.sheets.parseCapture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the task editor sheet works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class EditorLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun onlyAnOpenTaskPastItsDueIsLate() {
        assertTrue(isLate(item("a", at = NOW - 1), NOW))
        assertFalse(isLate(item("a", "done", NOW - 1), NOW))
        assertFalse(isLate(item("a"), NOW))
    }

    @Test fun editorPatchKeepsOnlyWhatChanged() {
        val row = item("a", "open", null, WORK, "text" to "notes")
        assertEquals(emptyMap<String, Any?>(), editorPatch(row, " task a ", "notes"))
        assertEquals(emptyMap<String, Any?>(), editorPatch(row, "  ", "notes"))
        assertEquals(mapOf("title" to "new"), editorPatch(row, " new ", "notes"))
        assertEquals(mapOf("text" to null), editorPatch(row, "task a", "  "))
        assertEquals(mapOf("text" to "more"), editorPatch(row, "task a", "more\n"))
    }

    @Test fun theTaskSheetOpensWithWhatYouActOn() {
        val note = "Look at https://docs.example.com\n- [ ] Ask Ada"
        val ask = item("a", "open", null, WORK, "source" to "slack", "draft" to "Yes, on Friday", "text" to note)
        assertEquals(
            listOf(
                TaskPart.Text, TaskPart.Checklist, TaskPart.Reply, TaskPart.Due, TaskPart.Buttons, TaskPart.Snooze,
                TaskPart.Repeat, TaskPart.Subtask, TaskPart.Links, TaskPart.Related
            ),
            taskParts(ask, note, readOnly = false)
        )
        assertEquals(
            listOf(TaskPart.Text, TaskPart.Due, TaskPart.Buttons, TaskPart.Snooze, TaskPart.Related),
            taskParts(item("a", "suggested"), "", readOnly = false)
        )
    }

    @Test fun theAskBoxMakesATaskOrAsks() {
        assertEquals(AskMode.Task, askMode("call the bank tomorrow 10", null))
        assertEquals(AskMode.Ask, askMode("what is due tomorrow", null))
        assertEquals(AskMode.Ask, askMode("call the bank tomorrow 10", AskMode.Ask))
        assertEquals(AskMode.Task, askMode("what is due tomorrow", AskMode.Task))
        val task = parseCapture("call the bank tomorrow 10", null, false, NOW)
        assertEquals("call the bank", task.text())
        assertEquals(NOW + DAY_MS - 30 * MINUTE_MS, task.at)
        val weekly = parseCapture("water plants every monday 9", null, false, NOW)
        assertEquals("water plants\nRepeats: every monday 09:00", weekly.text())
    }

    @Test fun quickAddReadsTheTimeAndLeavesTagsAndDurationsAsTyped() {
        val timed = parseCapture("#home write doc friday 10:00 30m", null, false, NOW)
        assertEquals("#home write doc 30m", timed.title)
        assertEquals(NOW + 6 * DAY_MS - 30 * MINUTE_MS, timed.at)
        val repeat = parseCapture("water plants every monday 9", null, false, NOW)
        assertEquals("water plants", repeat.title)
        assertEquals("Repeats: every monday 09:00", repeat.repeat)
        val picked = parseCapture("call Ann tomorrow", NOW + 5 * DAY_MS, true, NOW)
        assertEquals("call Ann tomorrow", picked.title)
        assertEquals(NOW + 5 * DAY_MS, picked.at)
    }
}
