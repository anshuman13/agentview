package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.Day
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the Tasks page works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class TasksLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private val day = 86_400_000L
    private fun meeting(id: String, title: String, profile: String = WORK, deleted: Boolean = false) =
        item(id, "open", null, profile, "title" to title).copy(table = "meetings", deleted = deleted)

    @Test fun reviewSplitDropsQueuedRepliesAndSplitsAtADay() {
        val fresh = item("a", "suggested")
        val old = item("b", "suggested").copy(updatedAt = NOW - 2 * day)
        val reply = item("c", "suggested", null, WORK, "source" to "slack")
        val r = reviewSplit(listOf(fresh, old, reply), NOW)
        assertEquals(listOf("a", "b"), r.all.map { it.id })
        assertEquals(listOf("a"), r.fresh.map { it.id })
        assertEquals(listOf("b"), r.older.map { it.id })
    }

    @Test fun pickingTogglesKeysAndKeepsListOrder() {
        assertEquals(setOf("w:a"), togglePick(null, "w:a"))
        assertEquals(setOf("w:b"), togglePick(setOf("w:a", "w:b"), "w:a"))
        val rows = listOf(item("a"), item("b"), item("c"))
        assertEquals(emptyList<Row>(), chosenRows(rows, null))
        assertEquals(listOf("a", "c"), chosenRows(rows, setOf(rows[2].key, rows[0].key, "gone")).map { it.id })
    }

    @Test fun allClearOnlyWhenNothingIsLeft() {
        val empty = Split(emptyList(), emptyList(), emptyList(), emptyList(), emptyList(), emptyList())
        assertTrue(tasksAllClear(empty, listOf(Day("today", "Today", NOW, emptyList())), emptyList()))
        assertFalse(tasksAllClear(empty, listOf(Day("today", "Today", NOW, listOf(item("a")))), emptyList()))
        assertFalse(tasksAllClear(empty, emptyList(), listOf(item("a", "suggested"))))
    }

    @Test fun taskMeetingMatchesProfileAndIdAndSkipsDeletedUnlessAsked() {
        val task = item("a", "open", null, WORK, "meeting_id" to "m1")
        val gone = meeting("m1", "Standup", deleted = true)
        assertNull(taskMeeting(task, listOf(gone, meeting("m1", "Other", PERSONAL))))
        assertEquals("Standup", taskMeeting(task, listOf(gone), withDeleted = true)?.title)
        assertNull(taskMeeting(item("b"), listOf(meeting("m1", "Standup"))))
    }

    @Test fun reviewHeaderNamesTheMeetingYourPromiseOrTheChannel() {
        val fromMeeting = item("a", "suggested", null, WORK, "meeting_id" to "m1", "people" to "Kim")
        assertEquals("Is this yours? · Standup", reviewHeader(fromMeeting, meeting("m1", "Standup")))
        assertEquals("Is this yours? · Kim", reviewHeader(fromMeeting, null))
        assertEquals(
            "You said · Slack",
            reviewHeader(item("said:1", "suggested", null, WORK, "source" to "slack"), null)
        )
        assertEquals(
            "Is this yours? · Slack",
            reviewHeader(item("b", "suggested", null, WORK, "source" to "slack"), null)
        )
    }
}
