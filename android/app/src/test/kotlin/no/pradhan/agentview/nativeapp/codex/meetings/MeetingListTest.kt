package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class MeetingListTest {
    @Before fun zone() {
        codexZone = HomeFixture.zone
    }

    private fun met(id: String, from: String, to: String, day: Int = 22, vararg f: Pair<String, Any?>) =
        HomeFixture.meeting(id, id, at(from, day), at(to, day), *f)

    private fun list(vararg m: Row, items: List<Row> = emptyList()) = meetingList(m.toList(), items, now)

    private fun ids(rows: List<FoldEntry<Row>>) = rows.flatMap {
        when (it) {
            is FoldEntry.One -> listOf(it.m.id)
            is FoldEntry.Fold -> it.rows.map { r -> r.id }
        }
    }

    private fun days(l: MeetingList) = named(l.days)

    private fun named(days: List<MeetingDay>) = days.map { it.label to ids(it.rows) }

    @Test fun theCardIsTheMeetingThatIsOn() {
        val l = list(met("next", "17:00", "17:30"), met("live", "16:00", "16:35"))
        assertEquals("live", l.card?.id)
        assertEquals(listOf("Later today" to listOf("next")), days(l))
    }

    @Test fun ofTwoAtOnceTheCardIsTheOneThatBeganFirst() {
        val l = list(met("second", "16:02", "16:30"), met("first", "15:30", "17:00"))
        assertEquals("first", l.card?.id)
        assertEquals(listOf("Today" to listOf("second")), days(l))
    }

    @Test fun theCardIsElseTheNextOneAlsoOnALaterDay() {
        assertEquals("next", list(met("over", "15:00", "16:05"), met("next", "17:00", "17:30")).card?.id)
        assertEquals("far", list(met("far", "09:00", "09:30", day = 31)).card?.id)
        assertNull(list(met("over", "15:00", "16:05")).card)
    }

    @Test fun anAllDayEventAndAFocusBlockAreOnlyRows() {
        val fair = HomeFixture.meeting("fair", "Fair", at("00:00"), at("00:00", 23))
        val l = list(fair, met("block:x", "16:00", "17:00"), met("next", "18:00", "18:30"))
        assertEquals("next", l.card?.id)
        assertEquals(listOf("Today" to listOf("fair", "block:x")), days(l))
        assertEquals("All day", l.comingLine(fair))
    }

    @Test fun theComingWeekIsByDayInTimeOrder() {
        val l = list(
            met("too-far", "09:00", "09:30", day = 30),
            met("last", "09:00", "09:30", day = 29),
            met("tomorrow-late", "14:00", "14:30", day = 23),
            met("tomorrow", "09:15", "09:30", day = 23),
            met("card", "17:00", "17:30"),
            met("thursday", "10:00", "10:30", day = 24)
        )
        assertEquals(
            listOf(
                "Tomorrow" to listOf("tomorrow", "tomorrow-late"),
                "Thu 24 December" to listOf("thursday"),
                "Tue 29 December" to listOf("last")
            ),
            days(l)
        )
    }

    @Test fun anEventFromYesterdayThatStillRunsIsUnderToday() {
        val trip = HomeFixture.meeting("trip", "Trip", at("10:00", 21), at("10:00", 23))
        val l = list(trip, met("card", "17:00", "17:30"))
        assertEquals(listOf("Today" to listOf("trip")), days(l))
    }

    @Test fun whatEndedIsEarlierByDayWithTheNewestFirst() {
        val l = list(
            met("monday", "10:00", "10:30", day = 21),
            met("friday", "10:00", "10:30", day = 18),
            met("ends-now", "15:00", "16:05"),
            met("live", "16:00", "16:35"),
            met("morning", "09:00", "09:30"),
            met("deleted", "11:00", "11:30").copy(deleted = true)
        )
        assertEquals(
            listOf(
                "Today" to listOf("ends-now", "morning"),
                "Yesterday" to listOf("monday"),
                "Fri 18 December" to listOf("friday")
            ),
            named(l.earlier)
        )
    }

    @Test fun nothingAtAllIsEmpty() {
        assertTrue(list().empty)
        val over = list(met("over", "15:00", "15:30"))
        assertTrue(!over.empty)
        assertTrue(!over.coming)
    }

    @Test fun anEarlierRowSaysOneThing() {
        val summary = met("a", "09:00", "09:30", 22, "summary" to "Short.")
        val left = met("b", "09:00", "09:30", 21)
        val quiet = met("c", "11:00", "11:30")
        val task = HomeFixture.item("t", "Send the slides", "meeting_id" to "b")
        val l = list(summary, left, quiet, items = listOf(task))
        assertEquals("Has a summary", l.earlierLine(summary))
        assertEquals("1 action for you", l.earlierLine(left))
        assertNull(l.earlierLine(quiet))
    }

    @Test fun aRoutineEarlierRowSaysHowOftenItIs() {
        val weekly = listOf(8, 15, 22).map { met("w$it", "09:00", "09:30", it, "title" to "Standup") }
        assertEquals("Weekly", list(*weekly.toTypedArray()).earlierLine(weekly.last()))
    }

    @Test fun theDayOfAQuestionFollowsItsMeeting() {
        assertEquals("yesterday", dayInLine(at("10:00", 21), now))
        assertEquals("Fri, 18 Dec", dayInLine(at("10:00", 18), now))
    }

    @Test fun firstDaysDropsTheDaysWithoutARowLeft() {
        val l = list(
            met("card", "17:00", "17:30"),
            met("a", "09:00", "09:30", day = 23),
            met("b", "10:00", "10:30", day = 23),
            met("c", "09:00", "09:30", day = 24)
        )
        assertEquals(listOf(listOf("a")), firstDays(l.days, 1).map { ids(it.rows) })
        assertEquals(listOf(listOf("a", "b"), listOf("c")), firstDays(l.days, 9).map { ids(it.rows) })
        assertEquals(0, firstDays(l.days, 0).size)
    }

    @Test fun theLineSaysWhenItIs() {
        assertEquals("Now, until 16:35", aheadTime(met("a", "16:00", "16:35"), now))
        assertEquals("In 12 min, until 17:00", aheadTime(met("a", "16:17", "17:00"), now))
        assertEquals("Today 18:00 to 18:30", aheadTime(met("a", "18:00", "18:30"), now))
        assertEquals("Tomorrow 09:15 to 09:30 · Blue", aheadLine(met("a", "09:15", "09:30", 23, "room" to "Blue"), now))
        assertEquals("Thu 24 December 10:00 to 10:30", aheadTime(met("a", "10:00", "10:30", 24), now))
    }

    @Test fun theSearchFindsAComingMeetingAndFiltersOnlyTheOnesThatBegan() {
        val all = listOf(met("demo old", "09:00", "09:30", 21), met("demo new", "09:00", "09:30", 23))
        assertEquals(listOf("demo old"), foundMeetings(all, "", emptySet(), now).map { it.id })
        assertEquals(setOf("demo old", "demo new"), foundMeetings(all, "demo", emptySet(), now).map { it.id }.toSet())
    }
}
