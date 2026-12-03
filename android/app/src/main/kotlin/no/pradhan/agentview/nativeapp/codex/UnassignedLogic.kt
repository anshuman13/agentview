package no.pradhan.agentview.nativeapp.codex

// shared/unassigned.ts: meeting actions nobody took, one group per meeting for the Tasks Unassigned section.
data class UnassignedRow(val key: String, val meeting: String?, val status: String?)
data class UnassignedMeeting(val key: String, val title: String?, val startsAt: Long?)
data class UnassignedGroup(val meeting: String?, val title: String?, val at: Long?, val keys: List<String>)

// Newest meeting first, rows in input order inside a group; rows whose meeting is missing go in a last group.
fun unassignedGroups(rows: List<UnassignedRow>, meetings: List<UnassignedMeeting>): List<UnassignedGroup> {
    val byKey = meetings.associateBy { it.key }
    val groups = LinkedHashMap<String, Pair<UnassignedMeeting, MutableList<String>>>()
    val lost = ArrayList<String>()
    for (r in rows) {
        if (r.status != "unassigned") continue
        val m = r.meeting?.let { byKey[it] }
        if (m == null) { lost.add(r.key); continue }
        groups.getOrPut(m.key) { m to ArrayList() }.second.add(r.key)
    }
    val out = groups.values.map { (m, keys) -> UnassignedGroup(m.key, m.title, m.startsAt, keys) }
        .sortedByDescending { it.at ?: Long.MIN_VALUE }
    return if (lost.isEmpty()) out else out + UnassignedGroup(null, null, null, lost)
}

// Groups of Row for the Tasks page; a row's meeting is matched by profile and id.
fun unassignedRowGroups(rows: List<Row>, meetings: List<Row>): List<Pair<UnassignedGroup, List<Row>>> {
    val byKey = rows.associateBy { it.key }
    val groups = unassignedGroups(
        rows.map { r -> UnassignedRow(r.key, r.meetingId?.takeIf { it.isNotEmpty() }?.let { "${r.profile}:$it" }, r.status) },
        meetings.filter { !it.deleted }.map { m -> UnassignedMeeting(m.key, m.title, m.startsAt) },
    )
    return groups.map { g -> g to g.keys.mapNotNull { byKey[it] } }
}
