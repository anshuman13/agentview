package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.tasks.TaskGroup
import no.pradhan.agentview.nativeapp.codex.tasks.byDue
import no.pradhan.agentview.nativeapp.codex.tasks.fromPeople
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.taskGroups
import no.pradhan.agentview.nativeapp.codex.tasks.waitsOnOther
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.needsState

// What the phone's Home shows and in what order: the meeting that is on or about to start, what needs you, then today.
// Go through takes the same list of what needs you.

const val NEEDS_ROWS = 3
const val TODAY_ROWS = 3

// A meeting that starts within this time gets the card with Join.
private const val SOON_MS = 30 * MINUTE_MS

// One thing that waits for you.
sealed interface Need {
    val key: String
    val at: Long

    // What Home counts as needing you.
    sealed interface Home : Need

    data class Chat(val chat: LiveChat) : Home {
        override val key get() = "chat:${chat.id}"
        override val at get() = chat.lastActive
    }

    // Something a person asked for in Slack or mail; drafted when a reply can be sent as it is.
    data class Ask(val row: Row) : Home {
        override val key get() = taskKey(row)
        override val at get() = row.madeAt
        val drafted get() = replyDrafts(row).isNotEmpty()
    }

    // A task Mordin found and you have not taken yet.
    data class Confirm(val row: Row) : Home {
        override val key get() = taskKey(row)
        override val at get() = row.madeAt
    }

    // A memory that waits for your OK. The Memory page goes through these; Home leaves them out.
    data class Claim(val fact: Row) : Need {
        override val key get() = "claim:${fact.key}"
        override val at get() = fact.long("at") ?: 0L
    }
}

private fun taskKey(r: Row) = "task:${r.key}"

fun needOf(r: Row): Need.Home = if (isAsk(r)) Need.Ask(r) else Need.Confirm(r)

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

// A meeting or a task of today; at is null when it has no clock time.
data class DayRow(val row: Row, val at: Long?)

class HomeRows(val chats: List<LiveChat>, val items: List<Row>, val meetings: List<Row>)

// soon is the meeting with the card, more how many of today do not fit, earlier the open tasks of days before.
class HomeLists(val soon: Row?, val needs: List<Need.Home>, val today: List<DayRow>, val more: Int, val earlier: Int) {
    val quiet get() = soon == null && needs.isEmpty() && today.isEmpty()
}

fun allDay(m: Row): Boolean {
    val start = m.startsAt ?: return false
    return (m.endsAt ?: start) - start >= ALL_DAY_MS
}

// The meetings that have not ended, from meetingsOf, so one on two calendars counts once.
private fun meetingsAhead(meetings: List<Row>, profile: String?, now: Long): List<Row> {
    val m = meetingsOf(meetings, profile, now)
    return (listOfNotNull(m.next, m.nextLater) + m.today).distinct()
        .filter { (it.endsAt ?: it.startsAt ?: 0L) > now }.sortedBy { it.startsAt }
}

// By time from now on, then what has no clock time, then the tasks whose time has passed.
private fun dayRows(meetings: List<Row>, tasks: List<Row>, now: Long): List<DayRow> {
    val (whole, met) = meetings.partition(::allDay)
    val (timed, dated) = tasks.partition { hasTime(it.at) }
    val (passed, ahead) = timed.partition { (it.at ?: 0L) < now }
    return (met.map { DayRow(it, it.startsAt) } + ahead.map { DayRow(it, it.at) }).sortedBy { it.at } +
        (whole + dated.sortedWith(byDue)).map { DayRow(it, null) } +
        passed.map { DayRow(it, it.at) }.sortedBy { it.at }
}

// brief: the morning brief is new and takes the first row of Today.
fun homeLists(rows: HomeRows, profile: String?, now: Long, brief: Boolean = false): HomeLists {
    val meetings = meetingsAhead(rows.meetings, profile, now)
    val soon = meetings.firstOrNull { !allDay(it) && (it.startsAt ?: 0L) - now <= SOON_MS }
    val end = dayEnd(now)
    val due = rows.items.filter {
        !it.deleted && it.status == "open" && it.source != "calendar" && !waitsOnOther(it) &&
            matchesProfile(profile, it) && (it.at ?: end) < end
    }
    val (earlier, today) = due.partition { (it.at ?: 0L) < dayStart(now) }
    val day = dayRows(meetings.filter { it != soon && (it.startsAt ?: 0L) < end }, today, now)
    val room = if (brief) TODAY_ROWS - 1 else TODAY_ROWS
    return HomeLists(
        soon,
        homeNeeds(rows.chats, rows.items, profile, now),
        day.take(room),
        maxOf(0, day.size - room),
        earlier.size
    )
}
