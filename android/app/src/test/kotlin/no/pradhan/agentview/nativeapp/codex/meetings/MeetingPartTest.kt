package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Actions
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Decisions
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Links
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.More
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.NewAction
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Notes
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Room
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Summary
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Waits
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import org.junit.Assert.assertEquals
import org.junit.Test

class MeetingPartTest {
    private val all = MeetingPart.entries.toSet()

    private fun parts(state: MState, has: Set<MeetingPart>) = meetingParts(state, false, has)

    @Test fun waitsAndNotesComeFirstUntilItEnds() {
        for (state in listOf(MState.Upcoming, MState.Live)) {
            assertEquals(
                listOf(Waits, Notes, Summary, Actions, Decisions, Room, More),
                parts(state, all)
            )
            assertEquals(listOf(Notes, More), parts(state, emptySet()))
        }
    }

    @Test fun summaryAndActionsComeFirstOnceItEnded() {
        for (state in listOf(MState.Waiting, MState.Done, MState.Missing)) {
            assertEquals(listOf(Summary, Actions, Decisions, Notes, More), parts(state, all))
            assertEquals(listOf(More), parts(state, emptySet()))
        }
    }

    @Test fun ownNotesStartWithTheNotes() {
        assertEquals(listOf(Notes, More), parts(MState.Manual, emptySet()))
        assertEquals(listOf(Notes, Actions, More), parts(MState.Manual, setOf(Actions)))
    }

    @Test fun anEventHasOnlyNotesActionsAndLinks() {
        assertEquals(listOf(Notes, Actions, NewAction, Links), meetingParts(MState.Upcoming, true, all))
        assertEquals(listOf(Notes, NewAction), meetingParts(MState.Upcoming, true, emptySet()))
    }

    @Test fun yourActionsAreOpenThenToConfirmThenDone() {
        val rows = listOf("done", "suggested", "dismissed", "open", "unassigned")
            .map { HomeFixture.item(it, it, "status" to it) }
        assertEquals(listOf("open", "suggested", "done"), yourActions(rows).map { it.id })
    }
}
