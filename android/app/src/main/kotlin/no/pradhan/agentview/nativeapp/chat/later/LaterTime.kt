package no.pradhan.agentview.nativeapp.chat.later

import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.localDay
import no.pradhan.agentview.nativeapp.codex.weekday

// Later on a request: the times it offers and how it says when it asks again. The desktop app has the same rules in
// chat/later.rs (shared/fixtures/later.json).
class LaterTime(val label: String, val at: Long)

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 60 * MINUTE_MS
private const val AFTERNOON = 14
private const val MORNING = 8
private const val WEEK = 7

// A deadline that has passed counts no more.
fun tooLate(at: Long, now: Long, deadline: Long?) = deadline != null && deadline > now && at > deadline

fun laterTimes(now: Long, deadline: Long?): List<LaterTime> {
    val hour = LaterTime("In an hour", now - now % MINUTE_MS + HOUR_MS)
    val rest = listOf(
        LaterTime("This afternoon", atHour(localDay(now), AFTERNOON)),
        LaterTime("Tomorrow", atHour(localDay(now).plusDays(1), MORNING))
    )
    return (listOf(hour) + rest.filter { it.at > hour.at }).filterNot { tooLate(it.at, now, deadline) }
}

// Why a picked time is no use, or null when it is.
fun notThen(at: Long, now: Long, deadline: Long?): String? = when {
    at <= now -> "This time has passed"
    tooLate(at, now, deadline) -> "The build stops before then"
    else -> null
}

// Nothing for today, else "tomorrow ", "Fri " or "30 Dec ".
private fun dayOf(until: Long, now: Long): String {
    val days = daysFrom(until, now)
    return when {
        days <= 0 -> ""
        days == 1L -> "tomorrow "
        days < WEEK -> "${weekday(until)} "
        else -> "${dayLabel(until)} "
    }
}

// In a list and the chat's header.
fun laterRow(until: Long, now: Long) = "Later, ${dayOf(until, now)}${clock(until)}"

// In the chat.
fun asksAgain(until: Long, now: Long) = "It asks again ${dayOf(until, now)}at ${clock(until)}"
