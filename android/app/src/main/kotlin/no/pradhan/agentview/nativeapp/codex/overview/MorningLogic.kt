package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.net.protocolJson

// shared/tasks/morning.ts: today's morning brief rows as Duet's "Topic: status" lines.
data class MorningRow(
    val section: String,
    val title: String,
    val meta: String,
    val item: String? = null,
    val meeting: String? = null
)
data class TaskRow(val title: String, val meta: String, val item: String)
data class MorningLine(val label: String, val text: String)

private val LABELS =
    linkedMapOf(
        "note" to "Note",
        "meetings" to "Meetings",
        "plan" to "Time",
        "tasks" to "Tasks",
        "waiting" to "Waiting",
        "asks" to "Slack asks",
        "said" to "You said",
        "left" to "From last workday",
        "closed" to "Closed by Codex",
        "maybe" to "Maybe done"
    )

private fun MorningRow.one() = if (meta.isNotEmpty()) "$title ($meta)" else title

// Sections listed one task per row, with their labels, so each opens its task; morningLines leaves them out.
val TASK_SECTIONS = listOf("closed", "maybe").associateWith { LABELS.getValue(it) }

fun taskRows(rows: List<MorningRow>, section: String) = rows.filter {
    it.section == section && it.item != null
}.map {
    TaskRow(
        it.title,
        it.meta,
        it.item!!
    )
}

fun morningLines(rows: List<MorningRow>): List<MorningLine> = LABELS.filterKeys {
    it !in TASK_SECTIONS
}.mapNotNull { (section, label) ->
    val of = rows.filter { it.section == section }
    if (of.isEmpty()) {
        null
    } else {
        MorningLine(
            label,
            if (section == "plan" || section == "note") {
                of.joinToString(
                    ", "
                ) { it.one() }
            } else {
                of[0].one() + if (of.size > 1) " and ${of.size - 1} more" else ""
            }
        )
    }
}

// The Morning brief section starts open before 12:00 local and folded from 12:00; the user's stored choice for today
// wins.
fun morningOpen(
    now: Long,
    choice: Boolean?
) = choice ?: (java.time.Instant.ofEpochMilli(now).atZone(codexZone).hour < NOON)

// The stored fold choice is "<day start>:<1|0>" and counts only on that day.
fun morningChoice(
    stored: String?,
    day: Long
): Boolean? = stored?.split(":")?.takeIf { it.size == 2 && it[0] == day.toString() }?.let { it[1] == "1" }

fun morningChoiceText(day: Long, open: Boolean) = "$day:${if (open) 1 else 0}"

fun parseMorningRows(json: String?): List<MorningRow> = runCatching {
    (protocolJson.parseToJsonElement(json ?: "[]") as? JsonArray).orEmpty().mapNotNull { e ->
        val o = e as? JsonObject ?: return@mapNotNull null
        fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
        val title = (o["title"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
        MorningRow(
            s("section") ?: "",
            title,
            s("meta") ?: "",
            s("item")?.takeIf { it.isNotEmpty() },
            s("meeting")?.takeIf { it.isNotEmpty() }
        )
    }
}.getOrDefault(emptyList())

fun morningBriefs(briefs: List<Row>, profile: String?, now: Long) =
    briefs.filter {
        !it.deleted && it.str("kind") == "morning" && it.long("from_at") == dayStart(now) && matchesProfile(profile, it)
    }

data class LiveItem(val id: String, val status: String?, val deleted: Boolean = false)
data class LiveMeeting(val id: String, val startsAt: Long?, val endsAt: Long?, val deleted: Boolean = false)
data class LiveBrief(val headline: String, val rows: List<MorningRow>)

private fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

// The brief as it stands now: ended meetings and done, dismissed or deleted tasks drop out (Closed by Codex stays), and
// the headline counts what is left.
fun liveMorning(rows: List<MorningRow>, items: List<LiveItem>, meetings: List<LiveMeeting>, now: Long): LiveBrief {
    fun gone(r: MorningRow): Boolean {
        if (r.section == "meetings" && r.meeting != null) {
            val m = meetings.firstOrNull { it.id == r.meeting } ?: return false
            return m.deleted || (m.endsAt ?: m.startsAt ?: Long.MAX_VALUE) <= now
        }
        if (r.item != null && r.section != "closed") {
            val i = items.firstOrNull { it.id == r.item } ?: return false
            return i.deleted || i.status == "done" || i.status == "dismissed"
        }
        return false
    }
    val left = rows.filterNot(::gone)
    val m = left.count { it.section == "meetings" }
    val t = left.count { it.section == "tasks" }
    val parts =
        listOfNotNull(
            if (m > 0) "${plural(m, "meeting")} left" else null,
            if (t > 0) "${plural(t, "task")} open" else null
        )
    return LiveBrief("Now: ${if (parts.isEmpty()) "all clear" else parts.joinToString(", ")}", left)
}
