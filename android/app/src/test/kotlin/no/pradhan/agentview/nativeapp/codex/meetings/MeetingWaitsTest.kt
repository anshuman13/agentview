package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val ADA = "ada.lovelace@example.com"
private const val GRACE = "grace.hopper@example.com"
private const val BOTH = """["$ADA","$GRACE"]"""

class MeetingWaitsTest {
    @Before fun zone() {
        codexZone = HomeFixture.zone
    }

    private fun weekly(id: String, from: String, to: String, day: Int = 22, vararg f: Pair<String, Any?>) =
        HomeFixture.meeting("cal:$id", "Weekly plan", at(from, day), at(to, day), "people" to BOTH, *f)

    private val next = weekly("next", "17:00", "17:30")
    private val last = weekly(
        "last",
        "17:00",
        "17:30",
        15,
        "others" to """[{"who":"Grace Hopper","what":"Send the numbers"},{"who":"Alan Turing","what":"Call"}]"""
    )

    private fun waits(vararg items: Row) = waitsOf(next, listOf(next, last), items.toList(), emptyList(), now)

    private fun said(rows: List<Wait>) = rows.map { it.who to it.what }

    @Test fun anAskOfAGuestAndYourOwnOpenActionWaitForYou() {
        val w = waits(
            HomeFixture.ask("a", "Book a room", "Ada Lovelace · DM", 2),
            HomeFixture.ask("b", "Not in this meeting", "Barbara Liskov · DM", 2),
            HomeFixture.item("c", "Write the plan", "meeting_id" to "cal:last"),
            HomeFixture.item("d", "Closed", "meeting_id" to "cal:last", "status" to "done")
        )
        assertEquals(listOf("Ada" to "Book a room", null to "Write the plan"), said(w.fromYou))
        assertEquals(listOf("Grace" to "Send the numbers"), said(w.fromThem))
    }

    @Test fun whatIsAssignedOrWaitedOnIsWhatYouWaitFor() {
        val w = waits(
            HomeFixture.item("a", "Check the budget", "meeting_id" to "cal:last", "assignee" to "Ada Lovelace"),
            HomeFixture.ask("b", "Waiting on Ada: the contract", "Ada Lovelace · DM", 2)
        )
        assertEquals(emptyList<Pair<String?, String>>(), said(w.fromYou))
        assertEquals(
            listOf("Grace" to "Send the numbers", "Ada" to "Check the budget", "Ada" to "the contract"),
            said(w.fromThem)
        )
    }

    @Test fun theHeadingNamesTheOnlyOneWhoWaits() {
        val ada = Wait(ADA, "Book a room")
        val grace = Wait(GRACE, "The plan")
        assertEquals("Ada waits for", fromYouTitle(listOf(ada)))
        assertEquals("You wait for Ada", fromThemTitle(listOf(ada)))
        assertNull(waitLine(ada, listOf(ada)))
        assertEquals("Others wait for", fromYouTitle(listOf(ada, grace)))
        assertEquals("Ada", waitLine(ada, listOf(ada, grace)))
    }

    @Test fun theCardSaysFirstWhatIsYours() {
        val room = listOf(Wait(ADA, "Book a room"))
        val plan = listOf(Wait(GRACE, "The plan"))
        assertEquals("Ada waits for: Book a room", cardWait(Waits(room, plan)))
        assertEquals("You wait for Grace: The plan", cardWait(Waits(emptyList(), plan)))
        assertNull(cardWait(Waits(emptyList(), emptyList())))
    }

    @Test fun theRoomIsAskedFromAnHourBeforeUntilTheEnd() {
        fun asked(from: String, to: String) =
            roomToAsk(weekly("x", from, to, 22, "room" to "Blue"), emptyList(), now)
        assertEquals("Blue", asked("17:05", "17:30"))
        assertEquals("Blue", asked("16:00", "16:06"))
        assertNull(asked("17:06", "17:30"))
        assertNull(asked("15:00", "16:05"))
    }

    @Test fun theRoomIsAskedOnceAndOnlyWhereOneIsKnown() {
        val room = weekly("last", "17:00", "17:30", 15, "room" to "Blue")
        assertNull(roomToAsk(next, listOf(next, last), now))
        assertEquals("Blue", roomToAsk(next, listOf(next, room), now))
        val answered = weekly("next", "17:00", "17:30", 22, "room_me" to 0)
        assertNull(roomToAsk(answered, listOf(answered, room), now))
        val alone = weekly("next", "17:00", "17:30", 22, "people" to "[]", "room" to "Blue")
        assertNull(roomToAsk(alone, emptyList(), now))
        val own = weekly("own", "17:00", "17:30", 22, "room" to "Blue").copy(id = "own")
        assertNull(roomToAsk(own, emptyList(), now))
    }

    @Test fun afterItTheRoomIsOnlyInTheMenu() {
        val over = weekly("x", "15:00", "15:30", 22, "room" to "Blue")
        assertNull(roomToAsk(over, emptyList(), now))
        assertTrue(roomLeftOpen(over, now))
        assertFalse(roomLeftOpen(weekly("x", "16:00", "16:30", 22, "room" to "Blue"), now))
        assertFalse(roomLeftOpen(weekly("x", "15:00", "15:30", 22, "room" to "Blue", "room_me" to 1), now))
    }
}
