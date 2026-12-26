package no.pradhan.agentview.nativeapp.codex

// One calendar event that arrived twice, by id or at the same time with a reworded title, shows once. The desktop has
// the same in hub/rows.rs.
private val WORD = Regex("[\\p{L}\\p{N}]+")

private fun words(t: String?) = WORD.findAll((t ?: "").lowercase()).map { it.value }.toSet()

// Two events with the same times are one when this share of the shorter title's words match.
private const val SHARED_WORDS = 0.6

fun sameEvent(a: Row, b: Row): Boolean {
    if (a.id == b.id) return true
    if (a.startsAt == null || a.startsAt != b.startsAt || a.endsAt != b.endsAt) return false
    return sameWords(words(a.title), words(b.title))
}

private fun sameWords(x: Set<String>, y: Set<String>): Boolean {
    val shared = x.count { it in y }
    return shared > 0 && shared >= SHARED_WORDS * minOf(x.size, y.size)
}

// Each row not the sameEvent as one kept before it. Only rows with the same times compare titles.
fun uniqueEvents(rows: List<Row>): List<Row> {
    val ids = HashSet<String>()
    val titles = HashMap<Pair<Long, Long?>, MutableList<Set<String>>>()
    return rows.filter { r ->
        if (r.id in ids) return@filter false
        val start = r.startsAt
        if (start != null) {
            val said = words(r.title)
            val sameTime = titles.getOrPut(start to r.endsAt) { ArrayList() }
            if (sameTime.any { sameWords(it, said) }) return@filter false
            sameTime.add(said)
        }
        ids.add(r.id)
    }
}
