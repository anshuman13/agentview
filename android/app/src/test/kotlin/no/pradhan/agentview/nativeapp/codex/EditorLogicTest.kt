package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.sheets.remindLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the task editor sheet works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class EditorLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private val day = 86_400_000L
    private val midnight = NOW - 630 * 60_000L

    @Test fun dueChipNamesTheDayTheTimeAndTheReminder() {
        assertEquals("No due", dueChipLabel(item("a"), NOW))
        assertEquals("Today 10:30", dueChipLabel(item("a", at = NOW), NOW))
        assertEquals("Tomorrow", dueChipLabel(item("a", at = midnight + day), NOW))
        assertEquals(
            "Today 10:30 · ${remindLabel(15)}",
            dueChipLabel(item("a", "open", NOW, WORK, "remind" to 15), NOW)
        )
        assertEquals("No due", dueChipLabel(item("a", "open", null, WORK, "remind" to 15), NOW))
    }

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

    @Test fun repeatChoicesNameTheDueDay() {
        assertEquals(listOf("Never", "Daily", "Weekdays", "Weekly", "Monthly"), repeatChoices(null).map { it.second })
        assertEquals(listOf("never", "daily", "weekdays", "weekly", "monthly"), repeatChoices(NOW).map { it.first })
        assertEquals("Weekly on Saturday", repeatChoices(NOW)[3].second)
        assertEquals("Monthly on the 7", repeatChoices(NOW)[4].second)
    }

    @Test fun tagsAreCleanedAddedOnceAndRemoved() {
        assertEquals("q4-plan", cleanTag("  #Q4-Plan! "))
        assertEquals(mapOf("tags" to "home q4"), addTagPatch("home", "#Q4"))
        assertEquals(mapOf("tags" to "home"), addTagPatch("home", "home"))
        assertNull(addTagPatch("home", " #! "))
        assertEquals(mapOf("tags" to "work"), removeTagPatch("home work", "home"))
        assertEquals(mapOf("tags" to null), removeTagPatch("home", "home"))
    }

    @Test fun aLinkedOldGoalStaysFirstInTheMenu() {
        val g1 = item("g1", "goal")
        val g2 = item("g2", "goal")
        val old = item("g0", "goal")
        assertEquals(listOf(g1, g2), goalChoices(null, listOf(g1, g2)))
        assertEquals(listOf(g1, g2), goalChoices(g2, listOf(g1, g2)))
        assertEquals(listOf(old, g1, g2), goalChoices(old, listOf(g1, g2)))
    }

    @Test fun smallHelpers() {
        assertEquals(PERSONAL, otherProfile(WORK))
        assertEquals(WORK, otherProfile(PERSONAL))
        assertEquals("call bank ~30m", withEstimateText(" call bank ", 30))
        assertEquals("title\nnotes", tidyInput("title", "notes"))
        assertEquals("title", tidyInput("title", "  "))
        assertFalse(canMarkNotDone(item("a")))
    }

    @Test fun snoozeChipsNameTheClockOrTheWeekdayNotTheLabelAgain() {
        // Monday 9 Nov 2026, 10:00 UTC.
        val now = java.time.ZonedDateTime.of(2026, 11, 9, 10, 0, 0, 0, ZoneId.of("UTC")).toInstant().toEpochMilli()
        val chips = SNOOZES.map { "${it.label} · ${snoozeWhen(it.label, it.at(now, null), now)}" }
        assertEquals(
            listOf(
                "In 1 hour · 11:00",
                "In 3 hours · 13:00",
                "Tonight · 19:00",
                "Tomorrow · 09:00",
                "Next week · Mon 09:00"
            ),
            chips
        )
        val later = now + 28 * 3_600_000L
        assertEquals("tomorrow 14:00", snoozeWhen("After next meeting", later, now))
    }
}
