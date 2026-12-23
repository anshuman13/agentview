package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.net.protocolJson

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

// The rows that still hold: without the meetings that ended and the tasks closed since. Both maps are by id.
fun liveMorning(rows: List<MorningRow>, items: Map<String, Row>, meetings: Map<String, Row>, now: Long) =
    rows.filterNot { r ->
        val item = r.item?.let(items::get)
        val meeting = r.meeting?.let(meetings::get)
        when (r.section) {
            "closed" -> false
            "meetings" -> meeting != null && isOver(meeting, now)
            else -> item != null && (item.deleted || isClosed(item))
        }
    }
