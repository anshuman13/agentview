package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.item
import no.pradhan.agentview.nativeapp.codex.overview.peopleNeeds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// The groups of the Tasks page and what a row in them says. NOW is Saturday 7 November 2026, 10:30 UTC.
class TaskGroupsTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private val ask = arrayOf<Pair<String, Any?>>("source" to "slack", "people" to "Ada Lovelace · DM")

    private val rows = listOf(
        item("late", at = NOW - 6 * DAY_MS),
        item("passed", at = NOW - HOUR_MS),
        item("tonight", at = NOW + HOUR_MS),
        item("ask", extra = ask),
        item("found", "suggested"),
        item("found-late", "suggested", NOW - DAY_MS),
        item("put-off", extra = ask + ("snoozed_until" to NOW + 2 * DAY_MS)),
        item("tomorrow", at = NOW + DAY_MS),
        item("far", at = NOW + 40 * DAY_MS),
        item("undated"),
        item("channel", extra = arrayOf("group_name" to "#support")),
        item("theirs", at = NOW - DAY_MS, extra = arrayOf("assignee" to "Bob")),
        item("home", profile = PERSONAL)
    )

    private fun ids(profile: String? = null, items: List<Row> = rows) =
        taskGroups(items, profile, NOW).mapValues { (_, g) -> g.map { it.id } }

    @Test fun everyOpenTaskIsInExactlyOneGroup() {
        val shown = ids().values.flatten()
        assertEquals(rows.map { it.id }.sorted(), shown.sorted())
        assertEquals(shown.distinct(), shown)
    }

    @Test fun eachTaskIsWhereYouLookForIt() {
        val groups = ids()
        assertEquals(TaskGroup.entries, groups.keys.toList())
        assertEquals(listOf("late"), groups[TaskGroup.Earlier])
        assertEquals(setOf("passed", "tonight"), groups[TaskGroup.Today]?.toSet())
        assertEquals(setOf("ask", "found", "found-late"), groups[TaskGroup.People]?.toSet())
        assertEquals(listOf("tomorrow", "put-off", "far"), groups[TaskGroup.Upcoming])
        assertEquals(setOf("undated", "channel", "home"), groups[TaskGroup.NoDate]?.toSet())
        assertEquals(listOf("theirs"), groups[TaskGroup.Waiting])
    }

    @Test fun goThroughOpensEveryRowFromPeople() {
        val later = item("found-later", "suggested", extra = arrayOf("snoozed_until" to NOW + DAY_MS))
        val asked = item("asked-later", "suggested", extra = ask + ("snoozed_until" to NOW + DAY_MS))
        val all = rows + later + asked
        val opened = peopleNeeds(all, null, NOW).map { it.key.substringAfterLast(':') }
        assertEquals(ids(items = all)[TaskGroup.People], opened)
    }

    @Test fun doneDeletedAndCalendarRowsAreInNoGroup() {
        val out = listOf(
            item("done", "done"),
            item("dismissed", "dismissed"),
            item("note", "note"),
            item("event", at = NOW, extra = arrayOf("source" to "calendar")),
            item("gone").copy(deleted = true)
        )
        assertEquals(emptyMap<TaskGroup, List<String>>(), ids(items = out))
        assertEquals(listOf("home"), ids(PERSONAL).values.flatten())
    }

    @Test fun lateIsCountedInDaysAndATimeThatPassedTodayIsNotLate() {
        assertEquals("6 days late", lateText(item("a", at = NOW - 6 * DAY_MS), NOW))
        assertEquals("1 day late", lateText(item("a", at = NOW - DAY_MS), NOW))
        assertNull(lateText(item("a", at = NOW - HOUR_MS), NOW))
        assertNull(lateText(item("a"), NOW))
        assertNull(lateText(item("a", "done", NOW - 6 * DAY_MS), NOW))
        assertEquals("09:30", taskTime(item("a", at = NOW - HOUR_MS), NOW))
    }

    @Test fun theTimeSaysWhatTheLineDoesNot() {
        assertNull(taskTime(item("a", at = NOW - 6 * DAY_MS), NOW))
        assertNull(taskTime(item("a"), NOW))
        assertEquals("Tomorrow", taskTime(item("a", at = NOW + DAY_MS), NOW))
        assertEquals("Tue", taskTime(item("a", at = NOW + 3 * DAY_MS), NOW))
        assertEquals("17 Dec", taskTime(item("a", at = NOW + 40 * DAY_MS), NOW))
    }

    @Test fun theLineSaysOneThing() {
        val none = { _: String -> null }
        val steps = "- [x] Book\n- [ ] Pay\n- [ ] Pack"
        assertEquals("1 of 3 steps done", taskDetail(item("a", extra = arrayOf("text" to steps)), none, true))
        assertEquals("Ada Lovelace", taskDetail(item("a", extra = ask), none, false))
        val drafted = ask + ("draft" to "Yes, on Friday")
        assertEquals("Ada Lovelace · reply is drafted", taskDetail(item("a", extra = drafted), none, false))
        val home = item("a", profile = PERSONAL)
        assertEquals("Personal", taskDetail(home, none, true))
        assertEquals("", taskDetail(home, none, false))
        assertEquals("", taskDetail(item("a", profile = WORK), none, true))
    }

    @Test fun theEstimateIsNotInTheTitleOfARow() =
        assertEquals("Plan the talk", taskTitle(item("a", extra = arrayOf("title" to "Plan the talk ~2h"))))
}
