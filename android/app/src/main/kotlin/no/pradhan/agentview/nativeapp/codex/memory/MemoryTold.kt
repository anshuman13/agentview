package no.pradhan.agentview.nativeapp.codex.memory

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.givenPreferences
import no.pradhan.agentview.nativeapp.codex.wiki.keyWords
import no.pradhan.agentview.nativeapp.net.ToldAt

// Which memories an answer had and which chats are told one. The desktop has the same rules in rules.rs, and both are
// checked by shared/fixtures/memory-told.json and memory-page.json.

// The ids of the memories a chat knew at `at`.
internal fun toldAt(log: List<ToldAt>, at: Long): List<String> = log.lastOrNull { it.at <= at }?.ids.orEmpty()

// The memories the chat knew when it answered at `at`. No agent says which of them it used, so the ones that share
// words with what was `said`, your message and the answer, come first.
internal fun remembered(log: List<ToldAt>, facts: List<Row>, at: Long, said: String): List<Row> {
    val words = keyWords(said)
    return toldAt(log, at).mapNotNull { id -> facts.firstOrNull { it.id == id } }
        .filter { !it.deleted && it.str("state") != "rejected" }
        .sortedWith(
            compareByDescending<Row> { f -> keyWords(f.str("text").orEmpty()).count { it in words } }
                .thenBy { !isPinned(it) }.thenByDescending { it.long("at") ?: 0L }
        )
}

internal fun toldTo(f: Row, facts: List<Row>): String {
    val contest = contestOf(f)
    return when {
        contest != null -> {
            val why = if (contest.note.isEmpty()) "" else ": ${contest.note}"
            "No new chat. It is contested by ${contest.by}$why"
        }
        givenPreferences(facts, f.profile).given.any { it.key == f.key } -> "Every new ${f.profile} chat"
        else -> "No new chat. There is only room for the pinned and newest ones."
    }
}

internal fun retiredLine(f: Row, now: Long): String {
    val at = f.times["state"] ?: 0L
    return if (at > 0) "Retired ${onDay(at, now)}" else "Retired"
}

// The keys of the rows that say whether they are work or personal: those with the same words on the other side.
internal fun twins(rows: List<Row>): Set<String> = rows.groupBy { it.str("text").orEmpty().trim().lowercase() }.values
    .filter { same -> same.distinctBy { it.profile }.size > 1 }
    .flatten().map { it.key }.toSet()
