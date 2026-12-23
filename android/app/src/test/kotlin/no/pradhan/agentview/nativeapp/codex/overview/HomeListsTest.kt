package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.ask
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.item
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.meeting
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.setup.SetupAction
import no.pradhan.agentview.nativeapp.codex.setup.SetupRow
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.needsYouCases
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class HomeListsTest {
    private val ada = "Ada Lovelace · DM"

    @Before fun zone() {
        codexZone = HomeFixture.zone
    }

    private fun keys(needs: List<Need>) = needs.map { it.key.substringAfterLast(':') }
    private fun ids(l: HomeLists) = l.today.map { it.row.id }
    private fun lists(
        items: List<Row> = emptyList(),
        meetings: List<Row> = emptyList(),
        profile: String? = null,
        brief: Boolean = false
    ) = homeLists(HomeRows(emptyList(), items, meetings), profile, now, brief)

    @Test fun waitingChatsThenDraftedAsksThenAsksThenTasksToConfirm() {
        val items = listOf(
            item("confirm-new", "a", "status" to "suggested"),
            item("confirm-old", "b", "status" to "suggested", made = now - 5),
            ask("ask-old", "c", ada, 9),
            ask("ask-new", "d", ada, 1),
            ask("drafted-old", "e", ada, 30, "draft" to "Yes"),
            ask("drafted-new", "f", ada, 20, "draft" to "Yes"),
        )
        val chats = listOf(LiveChat("old", pending = 1, lastActive = 1), LiveChat("new", pending = 1, lastActive = 2))
        val want = listOf(
            "new",
            "old",
            "drafted-new",
            "drafted-old",
            "ask-new",
            "ask-old",
            "confirm-new",
            "confirm-old"
        )
        assertEquals(want, keys(homeNeeds(chats, items, null, now)))
    }

    @Test fun onlyChatsThatWaitNeedYou() {
        for (c in needsYouCases()) {
            val want = c.expected.filter { it.second == ChatState.Needs }.map { it.first }.toSet()
            assertEquals(c.name, want, homeNeeds(c.chats, emptyList(), null, now).map { it.key.drop(5) }.toSet())
        }
    }

    @Test fun whatIsClosedSnoozedOrOfTheOtherProfileDoesNotNeedYou() {
        val items = listOf(
            ask("yes", "a", ada, 1),
            ask("back", "a", ada, 2, "snoozed_until" to now),
            ask("snoozed", "a", ada, 1, "snoozed_until" to now + 1),
            ask("done", "a", ada, 1, "status" to "done"),
            ask("dated", "a", ada, 1, "at" to now),
            ask("deleted", "a", ada, 1).copy(deleted = true),
            ask("other", "a", ada, 1).copy(profile = PERSONAL),
            item("typed", "a"),
            item("note", "a", "status" to "note"),
        )
        assertEquals(listOf("yes", "back"), keys(homeNeeds(emptyList(), items, WORK, now)))
    }

    @Test fun whatSomeoneElseDoesIsNotOnHome() {
        val bob = "assignee" to "Bob"
        val items = listOf(
            ask("ask", "a", ada, 1, bob),
            item("today", "a", "at" to at("19:00"), bob),
            item("undated", "a", bob),
            item("earlier", "a", "at" to at("10:00", 21), bob),
            item("mine", "a", "at" to at("19:00")),
        )
        val l = lists(items)
        assertEquals(emptyList<String>(), keys(l.needs))
        assertEquals(listOf("mine"), ids(l))
        assertEquals(0 to 0, l.more to l.earlier)
    }

    @Test fun nothingGivesNothing() {
        val l = lists()
        assertTrue(l.quiet)
        assertNull(leftLine(l.more, l.earlier))
    }

    @Test fun fiftyRowsShowThreeAndCountTheRest() {
        val today = (0 until 50).map { item("t%02d".format(it), "a", "at" to at("17:%02d".format(it))) }
        val asks = (0 until 50).map { ask("a$it", "a", ada, it) }
        val l = lists(today.shuffled() + asks)
        assertEquals(listOf("t00", "t01", "t02"), ids(l))
        assertEquals(47, l.more)
        assertEquals(50, l.needs.size)
    }

    @Test fun aLiveMeetingIsTheCardAndNotInToday() {
        val live = meeting("live", "a", at("15:30"), at("16:30"))
        val next = meeting("next", "b", at("16:20"), at("17:00"))
        val l = lists(meetings = listOf(next, live))
        assertEquals("live", l.soon?.id)
        assertEquals(listOf("next"), ids(l))
        assertEquals("Now, until 16:30", soonLine(live, now))
        assertEquals("In 15 min, until 17:00", soonLine(next, now))
    }

    @Test fun theCardComesThirtyMinutesBefore() {
        fun soon(start: Long) = lists(meetings = listOf(meeting("m", "a", start, start + HomeFixture.HOUR))).soon?.id
        assertEquals("m", soon(at("16:35")))
        assertNull(soon(at("16:36")))
        val whole = meeting("day", "a", at("00:00"), at("00:00", 23))
        val l = lists(meetings = listOf(whole))
        assertNull(l.soon)
        assertEquals("All day", dayLine(l.today.single(), now, false) { null })
    }

    @Test fun todayGoesByTimeThenWithoutATimeThenWhatHasPassed() {
        val items = listOf(
            item("passed", "a", "at" to at("14:00")),
            item("date", "a", "at" to at("09:00")),
            item("evening", "a", "at" to at("19:00")),
            item("tomorrow", "a", "at" to at("10:00", 23)),
            item("earlier", "a", "at" to at("10:00", 21)),
            item("undated", "a"),
        )
        val meetings = listOf(
            meeting("over", "a", at("10:00"), at("11:00")),
            meeting("dinner", "a", at("18:00"), at("18:30")),
        )
        val l = lists(items, meetings)
        assertEquals(listOf("dinner", "evening", "date"), ids(l))
        assertEquals(1 to 1, l.more to l.earlier)
        assertEquals("1 more today, 1 from earlier days", leftLine(l.more, l.earlier))
        assertEquals(listOf("dinner", "evening"), ids(lists(items, meetings, brief = true)))
        assertEquals(listOf("passed"), ids(lists(items.take(1))))
    }

    @Test fun theLastLineLeavesOutZero() {
        assertEquals("2 more today", leftLine(2, 0))
        assertEquals("4 from earlier days", leftLine(0, 4))
    }

    @Test fun aRowSaysOneThing() {
        val none = { _: String -> null }
        val chat = LiveChat("c", pending = 1)
        assertEquals("Run the tests?", needLine(Need.Chat(chat.copy(ask = "\nRun the tests?\nbun test")), none))
        assertEquals("Out of budget", needLine(Need.Chat(chat.copy(run = LiveRun("r", why = "Out of budget"))), none))
        assertEquals("Needs you", needLine(Need.Chat(chat), none))
        assertEquals("Ada · reply is drafted", needLine(needOf(HomeFixture.rollout), none))
        assertEquals("Barbara", needLine(needOf(HomeFixture.room), none))
        assertEquals("To confirm", needLine(needOf(HomeFixture.badges), none))
        assertEquals("2 of 4 steps done", dayLine(DayRow(HomeFixture.plan, 0), now, true, none))
        assertEquals("Personal", dayLine(DayRow(HomeFixture.milk, 0), now, true, none))
        assertNull(dayLine(DayRow(HomeFixture.milk, 0), now, false, none))
    }

    @Test fun oneLineNamesWhatIsBroken() {
        val scan = SyncScan("calendar:work", ok = 1, error = "expired", failed = 2)
        val setup = SetupRow("scan:calendar:work", "expired", "The work calendar does not sync: expired")
        val signIn = SetupRow("claude", "missing", "Sign in to Claude", SetupAction("Sign in", "signin"))
        val extra = SetupRow("slack", "missing", "Slack is not connected")
        assertNull(faultLine(listOf(extra), listOf(SyncScan("slack", ok = 2))))
        assertEquals("Work calendar is not syncing", faultLine(emptyList(), listOf(scan)))
        assertEquals("Work calendar is not syncing", faultLine(listOf(setup, extra), listOf(scan)))
        assertEquals("Work calendar is not syncing, 1 more", faultLine(listOf(signIn, setup), listOf(scan)))
        assertEquals("Sign in to Claude", faultLine(listOf(signIn), emptyList()))
    }

    @Test fun theTitleIsTheDate() = assertEquals("Tuesday 22 December", homeTitle(now))
}
