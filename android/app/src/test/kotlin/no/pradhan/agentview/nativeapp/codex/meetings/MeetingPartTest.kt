package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Actions
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Decisions
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Links
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.More
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.NewAction
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Notes
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Pins
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Prep
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Review
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPart.Summary
import org.junit.Assert.assertEquals
import org.junit.Test

class MeetingPartTest {
    private val all = MeetingPart.entries.toSet()

    private fun parts(state: MState, has: Set<MeetingPart>) = meetingParts(state, false, has)

    @Test fun prepAndNotesComeFirstUntilItEnds() {
        for (state in listOf(MState.Upcoming, MState.Live)) {
            assertEquals(
                listOf(Prep, Notes, Summary, Pins, Actions, Review, Decisions, Links, More),
                parts(state, all)
            )
            assertEquals(listOf(Notes, More), parts(state, emptySet()))
        }
    }

    @Test fun summaryAndActionsComeFirstOnceItEnded() {
        for (state in listOf(MState.Waiting, MState.Done, MState.Missing)) {
            assertEquals(listOf(Summary, Pins, Actions, Review, Decisions, Notes, Links, More), parts(state, all))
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
}
