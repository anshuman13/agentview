package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.decodeFromJsonElement
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.plural
import java.time.Instant

// The rules of the morning brief, which Mordin stores as one row for work and one for personal (docs/assistant.md). The
// desktop has the same in hub/home/rules.rs; both run shared/fixtures/morning-brief.json.

const val CHATS = "chats"

// One thing of the brief. key is its card, or CHATS; n its place over work and personal; slot the free time a task fits
// in; chats the live chats that waited.
@Serializable
data class BriefLine(
    val key: String,
    val title: String,
    val n: Int = 0,
    val why: String = "",
    val slot: List<Long> = emptyList(),
    val chats: List<String> = emptyList()
)

// Null when it is not a list. A line of an older hub has no key and is left out.
private fun linesIn(json: String?): List<BriefLine>? = runCatching {
    (protocolJson.parseToJsonElement(json.orEmpty()) as JsonArray).mapNotNull {
        runCatching { protocolJson.decodeFromJsonElement<BriefLine>(it) }.getOrNull()
    }
}.getOrNull()

// The lines of the day's rows in their order, each once; null when none can be read.
fun briefLines(rows: List<String?>): List<BriefLine>? {
    val read = rows.mapNotNull(::linesIn)
    return if (read.isEmpty()) null else read.flatten().distinctBy { it.key }.sortedBy { it.n }
}

// What still waits. open are the cards, chats those that wait, by id and title.
fun briefLeft(lines: List<BriefLine>, open: Set<String>, chats: Map<String, String>): List<BriefLine> =
    lines.mapNotNull { l -> if (l.key == CHATS) chatsLeft(l, chats) else l.takeIf { it.key in open } }

private fun chatsLeft(l: BriefLine, chats: Map<String, String>): BriefLine? {
    val waits = l.chats.filter { it in chats }
    if (waits.size == l.chats.size || waits.isEmpty()) return l.takeIf { waits.isNotEmpty() }
    val titles = waits.map(chats::getValue)
    val one = titles.singleOrNull()
    val title = if (one != null) "$one waits for you" else "${countOf(titles.size)} chats wait for you"
    val who = if (one != null) "It" else names(titles)
    return l.copy(title = title, why = "$who can't go on without you.", chats = waits)
}

private val COUNT = listOf("Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten")

fun countOf(n: Int) = COUNT.getOrElse(n - 2) { "$n" }

private const val NAMED = 3

private fun names(list: List<String>) = when {
    list.size > NAMED -> "${list.take(2).joinToString(", ")} and others"
    list.size > 1 -> "${list.dropLast(1).joinToString(", ")} and ${list.last()}"
    else -> list.joinToString("")
}

private const val NIGHT_FROM = 17
private const val NIGHT_TO = 8

// The head and the line of the card of several chats. at is when each stopped.
fun together(titles: List<String>, question: Boolean, at: List<Long>, now: Long): Pair<String, String> {
    val day = Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
    val night = atHour(day.minusDays(1), NIGHT_FROM)..atHour(day, NIGHT_TO)
    val line = when {
        !question -> "They can't go on without you."
        at.all { it in night } -> "They stopped at a question last night."
        else -> "They stopped at a question."
    }
    return "${names(titles)} need you" to line
}

// What a quiet brief says. meetings are by start.
fun nothingWaits(meetings: List<Pair<String, Long>>, now: Long): String {
    val today = meetings.filter { it.second in dayStart(now) until dayEnd(now) }
    val (title, at) = today.firstOrNull { it.second > now } ?: return "Nothing waits for you."
    val which = if (today.first().second > now) "first" else "next"
    return "Nothing waits for you. The $which meeting is $title at ${clock(at)}."
}

// How old a calendar is that could not be read.
fun lastRead(profile: String, at: Long, now: Long): String {
    val days = -daysFrom(at, now).toInt()
    val ago = when (days) {
        0 -> "at ${clock(at)}"
        1 -> "yesterday at ${clock(at)}"
        else -> "${plural(days, "day")} ago"
    }
    return "Your $profile calendar was last read $ago."
}

// The briefs by the start of their day, the work one first.
fun briefsByDay(briefs: List<Row>, profile: String?): Map<Long, List<Row>> = briefs
    .filter { !it.deleted && it.str("kind") == "morning" && it.long("from_at") != null && matchesProfile(profile, it) }
    .sortedBy { it.profile != WORK }.groupBy { it.long("from_at") ?: 0L }

// The things of today's brief, null when there is none.
fun briefToday(briefs: List<Row>, profile: String?, now: Long): List<BriefLine>? {
    val recent = briefs.filter { (it.long("from_at") ?: 0L) > now - 2 * DAY_MS }
    return briefsByDay(recent, profile)[dayStart(now)]?.let { day -> briefLines(day.map { it.str("rows") }) }
}
