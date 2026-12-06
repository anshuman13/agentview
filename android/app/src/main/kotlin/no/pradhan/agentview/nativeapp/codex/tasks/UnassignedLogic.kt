package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayHeading
import no.pradhan.agentview.nativeapp.codex.meetingTitle

// shared/tasks/unassigned.ts: meeting actions nobody took, one group per meeting for the Tasks Unassigned section.
data class UnassignedRow(val key: String, val meeting: String?, val status: String?)
data class UnassignedMeeting(val key: String, val title: String?, val startsAt: Long?)
data class UnassignedGroup(
    val meeting: String?,
    val title: String?,
    val at: Long?,
    val keys: List<String>,
    val old: Boolean
)

private const val WEEK_MS = 7 * 86_400_000L

// shared/tasks/unassigned.ts recentDrops: rows the hub dropped (dismissed, tag aged-out) in the last 7 days, newest
// drop first.
data class DroppedRow(val key: String, val status: String?, val tags: String?, val since: Long?)

fun recentDrops(rows: List<DroppedRow>, now: Long): List<String> =
    rows.filter {
        it.status == "dismissed" && "aged-out" in it.tags.orEmpty().split(" ") &&
            it.since != null && it.since >= now - WEEK_MS
    }
        .sortedByDescending { it.since }.map { it.key }

const val DROPPED_META = "Dropped after 14 days"

fun isDropped(r: Row) = r.status == "dismissed" && "aged-out" in r.str("tags").orEmpty().split(" ")

// A dropped row's meta: "<meeting> · <day>", or "No meeting · <drop day>" when the meeting is gone.
fun droppedMeta(meetingTitle: String?, meetingAt: Long?, droppedAt: Long, now: Long) =
    if (meetingTitle != null) {
        meetingTitle + (meetingAt?.let { " · ${dayHeading(it, now)}" } ?: "")
    } else {
        "No meeting · ${dayHeading(
            droppedAt,
            now
        )}"
    }

// Newest meeting first, rows in input order inside a group; rows whose meeting is missing go in a last group.
// A group is old when its meeting started more than 7 days before now; the missing-meeting group is old.
fun unassignedGroups(rows: List<UnassignedRow>, meetings: List<UnassignedMeeting>, now: Long): List<UnassignedGroup> {
    val byKey = meetings.associateBy { it.key }
    val groups = LinkedHashMap<String, Pair<UnassignedMeeting, MutableList<String>>>()
    val lost = ArrayList<String>()
    for (r in rows) {
        if (r.status != "unassigned") continue
        val m = r.meeting?.let { byKey[it] }
        if (m == null) {
            lost.add(r.key)
            continue
        }
        groups.getOrPut(m.key) { m to ArrayList() }.second.add(r.key)
    }
    val out = groups.values.map { (m, keys) ->
        UnassignedGroup(
            m.key,
            m.title,
            m.startsAt,
            keys,
            m.startsAt != null && m.startsAt < now - WEEK_MS
        )
    }
        .sortedByDescending { it.at ?: Long.MIN_VALUE }
    return if (lost.isEmpty()) out else out + UnassignedGroup(null, null, null, lost, true)
}

// Groups of Row for the Tasks page; a row's meeting is matched by profile and id.
fun unassignedRowGroups(rows: List<Row>, meetings: List<Row>, now: Long): List<Pair<UnassignedGroup, List<Row>>> {
    val byKey = rows.associateBy { it.key }
    val groups = unassignedGroups(
        rows.map { r ->
            UnassignedRow(
                r.key,
                r.meetingId?.takeIf { it.isNotEmpty() }?.let { "${r.profile}:$it" },
                r.status
            )
        },
        meetings.filter { !it.deleted }.map { m -> UnassignedMeeting(m.key, m.title, m.startsAt) },
        now,
    )
    return groups.map { g -> g to g.keys.mapNotNull { byKey[it] } }
}
