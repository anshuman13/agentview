package no.pradhan.agentview.nativeapp.codex.meetings

// The sections of a meeting's page below its title, and in which order they show.
enum class MeetingPart { Prep, Notes, Summary, Pins, Actions, Review, Decisions, NewAction, Links, More }

// has is the sections with something in them; a section without content does not show. Before and during a meeting Prep
// and the notes come first, after it the summary and the actions. Notes always show where you still write them, and
// after a meeting once there are some or you ask for them.
fun meetingParts(state: MState, event: Boolean, has: Set<MeetingPart>): List<MeetingPart> {
    val ahead = state == MState.Upcoming || state == MState.Live
    val order = when {
        event -> listOf(MeetingPart.Notes, MeetingPart.Actions, MeetingPart.NewAction, MeetingPart.Links)
        ahead -> listOf(MeetingPart.Prep, MeetingPart.Notes) + RECORD + LAST
        state == MState.Manual -> listOf(MeetingPart.Notes) + RECORD + LAST
        else -> RECORD + MeetingPart.Notes + LAST
    }
    val always = if (event || ahead || state == MState.Manual) ALWAYS + MeetingPart.Notes else ALWAYS
    return order.filter { it in has || it in always }
}

private val RECORD =
    listOf(MeetingPart.Summary, MeetingPart.Pins, MeetingPart.Actions, MeetingPart.Review, MeetingPart.Decisions)
private val LAST = listOf(MeetingPart.Links, MeetingPart.More)
private val ALWAYS = setOf(MeetingPart.NewAction, MeetingPart.More)
