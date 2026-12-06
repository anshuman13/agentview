package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetings.peopleOf
import no.pradhan.agentview.nativeapp.codex.meetings.sameName
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.wiki.keyWords
import no.pradhan.agentview.nativeapp.ui.UNTITLED

private fun peopleList(s: String?) = (s ?: "").split(",").map { it.trim() }.filter { it.isNotEmpty() }.distinct()

fun relatedTitle(r: Row) = r.title?.takeIf { it.isNotBlank() } ?: UNTITLED

fun relatedSlackTitle(r: Row) = if (r.title.isNullOrBlank() && r.text.isNullOrBlank()) "Slack" else shownTitle(r)

private fun relatedAt(r: Row) = if (r.table == "meetings") r.startsAt ?: 0 else r.updatedAt

// Mirrors relatedToTask of web/src/hub/ask/data/search.ts, checked by shared/fixtures/related-to-task.json.
// Past meetings and Slack chats of the saved task's profile: two shared shown title key words, or one plus a shared
// person. Most shared first, then newest (meeting start, Slack updated_at).
fun relatedToTask(items: List<Row>, meetings: List<Row>, task: Row, now: Long, max: Int = 5): List<Row> {
    val words = keyWords(shownTitle(task))
    if (words.isEmpty()) return emptyList()
    val sources = listOf(
        liveRows(meetings).filter {
            it.profile == task.profile
        }.map { it to listOf(it.title, it.str("notes"), it.str("summary"), it.str("decisions")) },
        items.filter {
            !it.deleted && it.profile == task.profile && it.source == "slack" && !it.sourceUrl.isNullOrEmpty()
        }.map { it to listOf(it.title, it.text, it.people) },
    )
    val n = LinkedHashMap<String, Pair<Row, Int>>()
    for (source in sources) {
        val indexed = source.map { (r, texts) -> r to keyWords(texts.joinToString(" ") { it ?: "" }) }
        for (w in words) {
            for ((r, ws) in indexed) if (w in ws) n[r.table + r.key] = r to (n[r.table + r.key]?.second ?: 0) + 1
        }
    }
    val mine = peopleList(task.people)
    return n.values.filter { (r, c) ->
        val meeting = r.table == "meetings"
        val skip = if (meeting) relatedAt(r) > now else r.id == task.id || !r.str("meeting_id").isNullOrEmpty()
        val people = if (meeting) peopleOf(r) else peopleList(r.people)
        !skip && (c >= 2 || mine.any { p -> people.any { sameName(p, it) } })
    }.sortedWith(
        compareByDescending<Pair<Row, Int>> {
            it.second
        }.thenByDescending { relatedAt(it.first) }
    ).take(max).map { it.first }
}
