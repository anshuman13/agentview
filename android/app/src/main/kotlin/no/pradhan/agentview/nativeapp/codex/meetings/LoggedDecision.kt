package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.search.parseQuery
import no.pradhan.agentview.nativeapp.codex.thread.decisionsOf
import no.pradhan.agentview.nativeapp.codex.wiki.DecisionKey
import no.pradhan.agentview.nativeapp.codex.wiki.decisionKey
import no.pradhan.agentview.nativeapp.codex.wiki.mayChange
import no.pradhan.agentview.nativeapp.codex.wiki.titleWords

// What the meetings decided. An older decision knows the later one of its series that may have changed it, as in the
// desktop's meetings/decisions.rs.
class LoggedDecision(val meeting: Row, val at: Int, val text: String, val newer: LoggedDecision? = null) {
    val key get() = "${meeting.key}#$at"
}

// The decisions of one meeting, with what the changes are looked up by.
private class Decided(val meeting: Row) {
    val texts = decisionsOf(meeting)
    val series = seriesTitle(meeting.title).ifEmpty { meeting.title.orEmpty().trim().lowercase() }
    val people = peopleOf(meeting)
    val keys: List<DecisionKey> by lazy { texts.map { decisionKey(it, meetingTitle(meeting)) } }
}

// Every decision of the meetings, which come with the newest first.
fun loggedDecisions(held: List<Row>): List<LoggedDecision> {
    val groups = held.map(::Decided).filter { it.texts.isNotEmpty() }
    val series = groups.filter { it.series.isNotEmpty() }.groupBy { it.meeting.profile to it.series }
    return groups.flatMap { g ->
        val later = series[g.meeting.profile to g.series].orEmpty().takeWhile { it !== g }
            .filter { it.meeting.startsAt!! > g.meeting.startsAt!! }
        g.texts.mapIndexed { i, text -> LoggedDecision(g.meeting, i, text, newerOf(g, i, later)) }
    }
}

// The newest later decision of the series that the Library's drift rule would hold against this one.
private fun newerOf(g: Decided, i: Int, later: List<Decided>): LoggedDecision? {
    if (later.isEmpty()) return null
    val title = titleWords(g.series)
    return later.firstNotNullOfOrNull { n ->
        val hit = n.keys.indexOfFirst { mayChange(it, g.keys[i].words, title) }
        if (hit >= 0 && sharesGuests(n.people, g.people)) LoggedDecision(n.meeting, hit, n.texts[hit]) else null
    }
}

// The decisions that have every word, in themselves, the meeting's title or a name.
fun findDecisions(log: List<LoggedDecision>, query: String): List<LoggedDecision> {
    val q = parseQuery(query)
    val words = q.words + q.tags + q.people
    val about = HashMap<String, String>()
    return if (words.isEmpty()) {
        log
    } else {
        log.filter { d ->
            val hay = about.getOrPut(d.meeting.key) {
                (listOf(meetingTitle(d.meeting)) + peopleOf(d.meeting).map(::displayName)).joinToString(" ").lowercase()
            }
            words.all { it in hay || it in d.text.lowercase() }
        }
    }
}
