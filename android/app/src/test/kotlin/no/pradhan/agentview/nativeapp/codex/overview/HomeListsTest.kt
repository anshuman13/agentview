package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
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
import org.junit.Before
import org.junit.Test

class HomeListsTest {
    private val ada = "Ada Lovelace · DM"

    @Before fun zone() {
        codexZone = HomeFixture.zone
    }

    private fun keys(needs: List<Need>) = needs.map { it.key.substringAfterLast(':') }

    @Test fun waitingChatsThenDraftedAsksThenAsksThenTasksToConfirm() {
        val items = listOf(
            item("confirm-new", "a", "status" to "suggested", made = now - 2 * HOUR_MS),
            item("confirm-old", "b", "status" to "suggested", made = now - 3 * HOUR_MS),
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

    @Test fun whatSomeoneElseDoesDoesNotNeedYou() {
        val items = listOf(ask("ask", "a", ada, 1, "assignee" to "Bob"))
        assertEquals(emptyList<Need>(), homeNeeds(emptyList(), items, null, now))
    }

    @Test fun aMeetingSaysHowLongItIsOnOrUntilItStarts() {
        assertEquals("Now, until 16:30", soonLine(meeting("live", "a", at("15:30"), at("16:30")), now))
        assertEquals("In 15 min, until 17:00", soonLine(meeting("next", "b", at("16:20"), at("17:00")), now))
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
        assertEquals("2 of 4 steps done", stepsLine(HomeFixture.plan))
        assertNull(stepsLine(HomeFixture.room))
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
}
