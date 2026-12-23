package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.minutesText
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.Instant
import java.time.LocalTime

// The morning briefs as Mordin stored them, one for work and one for personal (docs/assistant.md, the briefs table).

data class MorningRow(
    val section: String,
    val title: String,
    val meta: String,
    val item: String? = null,
    val meeting: String? = null
)

private fun morningRow(o: JsonObject): MorningRow? {
    fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
    val title = (o["title"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
    return MorningRow(
        s("section").orEmpty(),
        title,
        s("meta").orEmpty(),
        s("item")?.ifEmpty { null },
        s("meeting")?.ifEmpty { null }
    )
}

// Null when the rows cannot be read.
fun parseMorningRows(json: String?): List<MorningRow>? = runCatching {
    (protocolJson.parseToJsonElement(json.orEmpty()) as JsonArray).mapNotNull { (it as? JsonObject)?.let(::morningRow) }
}.getOrNull()

// The briefs by the start of their day, the work one first.
fun briefsByDay(briefs: List<Row>, profile: String?): Map<Long, List<Row>> = briefs
    .filter { !it.deleted && it.str("kind") == "morning" && it.long("from_at") != null && matchesProfile(profile, it) }
    .sortedBy { it.profile != WORK }.groupBy { it.long("from_at") ?: 0L }

private fun isOver(m: Row, now: Long) = m.deleted || (m.endsAt ?: m.startsAt ?: Long.MAX_VALUE) <= now

private const val MIN_FREE = 15
private const val HOUR_MIN = 60
private const val DAY_MIN = 24 * HOUR_MIN

private val LocalTime.minuteOfDay: Int get() = hour * HOUR_MIN + minute

// "08:00-09:30" in minutes of the day.
private fun minutesSpan(text: String): Pair<Int, Int>? = runCatching {
    val (a, b) = text.split("-").map { LocalTime.parse(it).minuteOfDay }
    a to b
}.getOrNull()

private fun clockOf(minute: Int) = "%02d:%02d".format(minute / HOUR_MIN, minute % HOUR_MIN)

// The free time that is left at this minute of the brief's day, null once it is over. A row without hours stays.
private fun freeLeft(r: MorningRow, minute: Int): MorningRow? {
    val spans = r.meta.split(", ").mapNotNull(::minutesSpan)
    val left = spans.map { (a, b) -> maxOf(a, minute) to b }.filter { (a, b) -> b - a >= MIN_FREE }
    return when {
        spans.isEmpty() -> r
        left.isEmpty() -> null
        else -> r.copy(
            title = "Free ${minutesText(left.sumOf { (a, b) -> b - a })}",
            meta = left.joinToString(", ") { (a, b) -> "${clockOf(a)}-${clockOf(b)}" }
        )
    }
}

// The minute of the brief's day it is now: all of it has passed on a later day.
private fun minuteOf(day: Long, now: Long): Int = when {
    dayStart(now) > dayStart(day) -> DAY_MIN
    else -> Instant.ofEpochMilli(now).atZone(codexZone).toLocalTime().minuteOfDay
}

// The rows of the brief of this day that still hold: without the meetings that ended, the free hours that passed and
// the tasks closed since. Both maps are by id.
fun liveMorning(
    rows: List<MorningRow>,
    items: Map<String, Row>,
    meetings: Map<String, Row>,
    day: Long,
    now: Long
): List<MorningRow> {
    val minute = minuteOf(day, now)
    return rows.filterNot { r ->
        val item = r.item?.let(items::get)
        val meeting = r.meeting?.let(meetings::get)
        when (r.section) {
            "closed" -> false
            "meetings" -> meeting != null && isOver(meeting, now)
            else -> item != null && (item.deleted || isClosed(item))
        }
    }.mapNotNull { if (it.section == "plan") freeLeft(it, minute) else it }
}
