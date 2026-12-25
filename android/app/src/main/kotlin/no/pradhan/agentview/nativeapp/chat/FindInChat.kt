package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.gap
import no.pradhan.agentview.nativeapp.chat.voice.best
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords

// The ids, oldest first, of the user prompts and top-level replies holding every word of
// the query, ignoring case, the rule the sidebar message search uses; none under two characters. A reply inside a
// turn's work is found too: the transcript shows the fold that holds it. With no hit and an `at` (a message hit's
// time), the row that ends the turn holding that time.
fun findInChat(events: List<ChatEvent>, query: String, at: Long? = null): List<String> {
    if (query.trim().length < 2) return emptyList()
    val words = queryWords(query)
    val hits = mutableListOf<String>()
    val turns = mutableListOf<Pair<Long, String>>()
    for (e in events) {
        if (e.kind == "user") {
            turns.add(e.at to e.id)
        } else if (e.kind == "assistant" && e.parent == null) {
            if (turns.isNotEmpty()) turns[turns.size - 1] = turns.last().first to e.id
        } else {
            continue
        }
        if (matchesWords(words, e.text)) hits.add(e.id)
    }
    if (hits.isNotEmpty() || at == null) return hits
    return listOfNotNull((turns.lastOrNull { it.first <= at } ?: turns.firstOrNull())?.second)
}

// A message a search found, waiting for its chat, which opens at it. `at` is the hit's time, null when unknown.
// `sessionId` is the chat's root; `sub` the sub-chat the hit is in, which opens among the earlier sub-chats unless it
// is the live one.
class FindRequest(val sessionId: String, val query: String, val at: Long?, val sub: String? = null) {
    // The older messages it is in are on their way.
    internal var loading = false
}

// Whether the hit lies before the loaded events, older than the first one, or with no
// time, not found in them.
fun hitBeforeLoaded(events: List<ChatEvent>, query: String, at: Long?): Boolean =
    if (at == null) findInChat(events, query).isEmpty() else events.isEmpty() || events[0].at > at

// The index in hits of the hit whose event time is nearest `at`, the earliest on a tie;
// the last hit when `at` or every hit's time is missing.
fun findStart(events: List<ChatEvent>, hits: List<String>, at: Long?): Int {
    val last = maxOf(hits.size - 1, 0)
    if (at == null) return last
    val times = events.associate { it.id to it.at }
    var best = -1
    var gap = Long.MAX_VALUE
    hits.forEachIndexed { i, id ->
        val t = times[id] ?: 0L
        if (t != 0L && Math.abs(t - at) < gap) {
            best = i
            gap = Math.abs(t - at)
        }
    }
    return if (best < 0) last else best
}
