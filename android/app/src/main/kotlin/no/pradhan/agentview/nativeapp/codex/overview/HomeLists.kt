package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.meetings.isBlock
import no.pradhan.agentview.nativeapp.codex.snoozeLaterAt
import no.pradhan.agentview.nativeapp.codex.tasks.TaskGroup
import no.pradhan.agentview.nativeapp.codex.tasks.fromPeople
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.taskGroups
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.needsState

// What needs you and in what order, for the thread's cards and Go through, and the meetings to come.

private fun rank(n: Need.Home) = when (n) {
    is Need.Chat -> 0
    is Need.Ask -> if (n.drafted) 1 else 2
    is Need.Confirm -> CONFIRM_RANK
}

private const val CONFIRM_RANK = 3

// Chats that wait, asks with a drafted reply, the other asks, then tasks to confirm; the newest first in each. A chat
// that failed or finished does not wait.
fun homeNeeds(chats: List<LiveChat>, items: List<Row>, profile: String?, now: Long): List<Need.Home> {
    val waiting = chats.filter { it.needsState() == ChatState.Needs }.map { Need.Chat(it) }
    val tasks = items.filter {
        !it.deleted && fromPeople(it) && matchesProfile(profile, it) &&
            (it.snoozedUntil ?: 0L) <= now
    }.map(::needOf)
    return (waiting + tasks).sortedWith(
        compareBy<Need.Home> { rank(it) }.thenByDescending { it.at }.thenBy { it.key }
    )
}

// What the group From people on Tasks holds, in its order, also what was put off before it was confirmed.
fun peopleNeeds(items: List<Row>, profile: String?, now: Long): List<Need.Home> =
    taskGroups(items, profile, now)[TaskGroup.People].orEmpty().map(::needOf)

// Later moves an open task to the next morning. A suggested one keeps no date, so it only stays away until then.
fun TaskActions.putOff(r: Row, now: Long) =
    if (r.status == "suggested") snoozeAsk(r, snoozeLaterAt(r.at, now, r.profile)) else snoozeLater(r)

fun allDay(m: Row): Boolean {
    val start = m.startsAt ?: return false
    return (m.endsAt ?: start) - start >= ALL_DAY_MS
}

// Every meeting without focus blocks. One on both calendars, or copied with another id, counts once.
fun dayMeetings(meetings: List<Row>, profile: String?): List<Row> = uniqueEvents(
    meetings.filter { !it.deleted && it.startsAt != null && matchesProfile(profile, it) && !isBlock(it) }
)

// Those that have not ended, by start.
fun comingMeetings(meetings: List<Row>, profile: String?, now: Long): List<Row> =
    dayMeetings(meetings, profile).filter { (it.endsAt ?: it.startsAt ?: 0L) > now }.sortedBy { it.startsAt }
