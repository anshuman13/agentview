package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.codexZone
import java.time.Instant

// What stands first, until when it can be put off, and the words of an ask. The desktop has the same in
// hub/home/first.rs; both run shared/fixtures/home-first.json.

// A meeting that starts within this time comes first.
private const val SOON_MS = 30 * MINUTE_MS

// How long after its start one you have not joined keeps its place.
private const val LATE_JOIN_MS = 10 * MINUTE_MS

const val OFFLINE = "offline"
const val FULL = "full"

// In the order of what waits. After is a meeting that is over, Drafted an ask with a reply that can be sent.
enum class NeedKind { Chat, After, Drafted, Ask, Confirm, Unsure, Setup }

data class Waiter(val key: String, val kind: NeedKind, val at: Long)

data class Meet(val key: String, val starts: Long, val ends: Long, val link: Boolean, val joined: Boolean)

// connections is what needs a new sign-in or fails, away what was put off and until when.
class Waiting(
    val offline: Boolean = false,
    val full: Boolean = false,
    val connections: List<String> = emptyList(),
    val meetings: List<Meet> = emptyList(),
    val needs: List<Waiter> = emptyList(),
    val away: Map<String, Long> = emptyMap()
)

private fun Meet.isSoon(now: Long): Boolean {
    val left = starts - now
    // Without a link there is nothing to join late.
    return !joined && (left in 1..SOON_MS || (link && ends > now && left in -LATE_JOIN_MS..0))
}

private fun Meet.isOn(now: Long) = joined && starts <= now + SOON_MS && ends > now

// The keys of what needs you now, the first one on top. A meeting you joined comes last while it is on.
fun firstOf(w: Waiting, now: Long): List<String> {
    if (w.offline) return listOf(OFFLINE)
    val meetings = w.meetings.sortedWith(compareBy({ it.starts }, { it.key }))
    val here = { key: String -> (w.away[key] ?: 0L) <= now }
    val needs = w.needs.filter { here(it.key) }
        .sortedWith(compareBy<Waiter> { it.kind }.thenByDescending { it.at }.thenBy { it.key })
    return meetings.filter { it.isSoon(now) }.map { it.key } + listOf(FULL).filter { w.full } +
        w.connections.filter(here) + needs.map { it.key } + meetings.filter { it.isOn(now) }.map { it.key }
}

private const val NOON_HOUR = 13
private const val EVENING_HOUR = 18
private const val MORNING_HOUR = 8

// The choices of Later. A part of today that is less than an hour away is left out.
fun laterTimes(now: Long): List<Pair<String, Long>> {
    val day = Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
    val hour = now + HOUR_MS
    val (noon, evening) = atHour(day, NOON_HOUR) to atHour(day, EVENING_HOUR)
    val part = when {
        hour < noon -> "This afternoon" to noon
        hour < evening -> "This evening" to evening
        else -> null
    }
    return listOfNotNull("In an hour" to hour, part, "Tomorrow" to atHour(day.plusDays(1), MORNING_HOUR))
}

private val ENDS = setOf('.', '?', '!', '…')

fun sentence(text: String) = text.trim().let { if (it.lastOrNull() in ENDS) it else "$it." }

private val REPLY_TO = Regex("^(?i:reply|respond|answer) to (.+)$")

// More capitalised words are the rest of the name.
private val ABOUT = Regex("^(?: \\p{Lu}\\S*?)*(, |: | about )(.+)$")

// What an ask says: who asks, about what when its title has it, and the line under that. who is the first name, people
// everyone who waits.
fun askWords(who: String, people: String, title: String, text: String): Pair<String, String> {
    val body = text.trim()
    val (head, said) = askHead(who, people, title.trim())
    return head to (if (body.isEmpty() || body == title.trim()) said else body)
}

private fun askHead(who: String, people: String, title: String): Pair<String, String> {
    val to = REPLY_TO.find(title)?.groupValues?.get(1).orEmpty()
    val about = if (to.startsWith(who)) ABOUT.find(to.removePrefix(who)) else null
    return when {
        people.isNotEmpty() && to.trimEnd('.') == people -> "$who waits for a reply" to ""
        about == null -> "$who asks" to sentence(title)
        about.groupValues[1] == " about " -> "$who asks about ${about.groupValues[2].trimEnd { it in ENDS }}" to ""
        else -> "$who asks" to sentence(about.groupValues[2]).replaceFirstChar(Char::uppercase)
    }
}
