package no.pradhan.agentview.nativeapp.codex

// web shared/taskSearch.ts searchTasks: every word in title, notes, people, source or tags (a #word in tags only);
// open, suggested and unassigned first, then notes, then done; every word in the title before some before none;
// open rows by due time (undated last), notes and done rows newest first.
fun searchTasks(rows: List<Row>, query: String): List<Row> {
    val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    val tagWords = words.filter { it.startsWith("#") }.map { it.drop(1) }.filter { it.isNotEmpty() }
    val plain = words.filter { !it.startsWith("#") }
    if (tagWords.isEmpty() && plain.isEmpty()) return emptyList()
    data class Hit(val row: Row, val group: Int, val tier: Int)
    val hits = rows.mapNotNull { r ->
        val tags = tagList(r.tags?.lowercase()).map { it.removePrefix("#") }
        if (!tagWords.all { w -> tags.any { it.contains(w) } }) return@mapNotNull null
        val hay = listOf(r.title, r.text, r.people, r.source, tags.joinToString(" ")).joinToString(" ") { (it ?: "").lowercase() }
        if (!plain.all { hay.contains(it) }) return@mapNotNull null
        val title = (r.title ?: "").lowercase()
        val inTitle = plain.count { title.contains(it) }
        val group = when (r.status) { "done" -> 2; "note" -> 1; else -> 0 }
        Hit(r, group, if (inTitle == plain.size) 0 else if (inTitle > 0) 1 else 2)
    }
    return hits.sortedWith(compareBy<Hit>({ it.group }, { it.tier }).then { a, b ->
        if (a.group == 0) {
            val x = a.row.at
            val y = b.row.at
            if (x == null) (if (y == null) 0 else 1) else if (y == null) -1 else x.compareTo(y)
        } else b.row.updatedAt.compareTo(a.row.updatedAt)
    }).map { it.row }
}

// web shared/taskSearch.ts hitState: what a search hit is, in the task row's words.
fun hitState(row: Row, now: Long, due: (Long) -> String = { whenText(it, now) }, day: (Long) -> String = ::dayLabel): String? = when (row.status) {
    "done", "dismissed" -> "Done ${day(row.updatedAt)}"
    "note" -> "Note"
    "suggested" -> "To review"
    else -> row.at?.let { if (it < now) "Overdue" else "Due ${due(it)}" }
}

// A search hit's meta parts: the profile only under Show All, then the state, then the snippet.
fun hitParts(h: Hit, all: Boolean): List<String> = listOfNotNull(profileLabel(h.row.profile).takeIf { all }, h.state, h.snippet).filter { it.isNotEmpty() }
