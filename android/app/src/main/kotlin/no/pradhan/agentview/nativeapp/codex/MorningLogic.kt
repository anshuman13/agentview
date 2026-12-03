package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.net.protocolJson

// shared/morning.ts: today's morning brief rows as Duet's "Topic: status" lines.
data class MorningRow(val section: String, val title: String, val meta: String, val item: String? = null)
data class TaskRow(val title: String, val meta: String, val item: String)
data class MorningLine(val label: String, val text: String)

private val LABELS = linkedMapOf("note" to "Note", "meetings" to "Meetings", "plan" to "Time", "tasks" to "Tasks", "waiting" to "Waiting", "asks" to "Slack asks", "said" to "You said", "left" to "From last workday", "closed" to "Closed by Codex", "maybe" to "Maybe done")

private fun MorningRow.one() = if (meta.isNotEmpty()) "$title ($meta)" else title

// Sections listed one task per row, with their labels, so each opens its task; morningLines leaves them out.
val TASK_SECTIONS = listOf("closed", "maybe").associateWith { LABELS.getValue(it) }

fun taskRows(rows: List<MorningRow>, section: String) = rows.filter { it.section == section && it.item != null }.map { TaskRow(it.title, it.meta, it.item!!) }

fun morningLines(rows: List<MorningRow>): List<MorningLine> = LABELS.filterKeys { it !in TASK_SECTIONS }.mapNotNull { (section, label) ->
    val of = rows.filter { it.section == section }
    if (of.isEmpty()) null
    else MorningLine(label, if (section == "plan" || section == "note") of.joinToString(", ") { it.one() } else of[0].one() + if (of.size > 1) " and ${of.size - 1} more" else "")
}

// The Morning brief section starts open before 12:00 local and folded from 12:00; the user's stored choice for today wins.
fun morningOpen(now: Long, choice: Boolean?) = choice ?: (java.time.Instant.ofEpochMilli(now).atZone(codexZone).hour < 12)

// The stored fold choice is "<day start>:<1|0>" and counts only on that day.
fun morningChoice(stored: String?, day: Long): Boolean? = stored?.split(":")?.takeIf { it.size == 2 && it[0] == day.toString() }?.let { it[1] == "1" }

fun morningChoiceText(day: Long, open: Boolean) = "$day:${if (open) 1 else 0}"

fun parseMorningRows(json: String?): List<MorningRow> = runCatching {
    (protocolJson.parseToJsonElement(json ?: "[]") as? JsonArray).orEmpty().mapNotNull { e ->
        val o = e as? JsonObject ?: return@mapNotNull null
        fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
        val title = (o["title"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
        MorningRow(s("section") ?: "", title, s("meta") ?: "", s("item")?.takeIf { it.isNotEmpty() })
    }
}.getOrDefault(emptyList())

fun morningBriefs(briefs: List<Row>, profile: String?, now: Long) =
    briefs.filter { !it.deleted && it.str("kind") == "morning" && it.long("from_at") == dayStart(now) && matchesProfile(profile, it) }
