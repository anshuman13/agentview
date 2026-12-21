package no.pradhan.agentview.nativeapp.codex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the Tasks page works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class TasksLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun meeting(id: String, title: String, profile: String = WORK, deleted: Boolean = false) =
        item(id, "open", null, profile, "title" to title).copy(table = "meetings", deleted = deleted)

    @Test fun pickingTogglesKeysAndKeepsListOrder() {
        assertEquals(setOf("w:a"), togglePick(null, "w:a"))
        assertEquals(setOf("w:b"), togglePick(setOf("w:a", "w:b"), "w:a"))
        val rows = listOf(item("a"), item("b"), item("c"))
        assertEquals(emptyList<Row>(), chosenRows(rows, null))
        assertEquals(listOf("a", "c"), chosenRows(rows, setOf(rows[2].key, rows[0].key, "gone")).map { it.id })
    }

    @Test fun taskMeetingMatchesProfileAndIdAndSkipsDeletedUnlessAsked() {
        val task = item("a", "open", null, WORK, "meeting_id" to "m1")
        val gone = meeting("m1", "Standup", deleted = true)
        assertNull(taskMeeting(task, listOf(gone, meeting("m1", "Other", PERSONAL))))
        assertEquals("Standup", taskMeeting(task, listOf(gone), withDeleted = true)?.title)
        assertNull(taskMeeting(item("b"), listOf(meeting("m1", "Standup"))))
    }
}
