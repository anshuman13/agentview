package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.rememberSettled

// The route of the meetings' search, under the Meetings page.
const val MEETING_SEARCH = "meetings:search"

private const val SEARCH_SETTLE_MS = 300L
private const val PAGE_SIZE = 50

// What the hub finds in the transcripts for words, by meeting key.
@Composable
private fun rememberSaid(hub: Hub, words: String, profile: String?): Map<String, String> {
    val settled = rememberSettled(words, SEARCH_SETTLE_MS)
    val hits by produceState(emptyMap<String, String>(), settled, profile) {
        value = emptyMap()
        if (settled.isNotEmpty()) {
            value = saidByKey(
                attempt { hub.meetings.searchTranscripts(settled, profile) }.getOrDefault(emptyList())
            )
        }
    }
    return if (settled == words) hits else emptyMap()
}

// Finds a meeting by its title, people, notes, summary, decisions or transcript, narrowed by the filter chips.
@Composable
internal fun MeetingSearchPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    chips: Set<String>,
    onChip: (String) -> Unit,
    to: MeetingRoutes
) {
    var query by rememberSaveable { mutableStateOf("") }
    var shown by rememberSaveable(query, chips.joinToString()) { mutableIntStateOf(PAGE_SIZE) }
    val words = remember(query) { meetingSearchWords(query) }
    val said = rememberSaid(hub, words, profile)
    val kept = remember(st.meetings, st.items, profile, chips, now / MINUTE_MS) {
        filterMeetings(liveRows(st.meetings.filter { matchesProfile(profile, it) }), st.items, chips, now)
    }
    val found = remember(kept, query, said) { foundMeetings(kept, query, said.keys, now) }
    val asked = query.isNotBlank() || chips.isNotEmpty()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        item(key = "search") { SearchField(query, { query = it }, "Search meetings") }
        item(key = "chips") { ChipRow { MEETING_CHIPS.forEach { c -> Chip(c, { onChip(c) }, on = c in chips) } } }
        if (!asked) return@LazyColumn
        items(found.take(shown), key = { it.key }) { m -> FoundRow(m, said[m.key], words, now, to) }
        if (found.size > shown) {
            item(key = "more") { MoreRow("Show ${found.size - shown} more", { shown += PAGE_SIZE }, start = TimeText) }
        }
        if (found.isEmpty()) item(key = "none") { NoMeetings(chips, onChip) }
    }
}

// A transcript hit shows the line that was said and opens the meeting there.
@Composable
private fun FoundRow(m: Row, said: String?, words: String, now: Long, to: MeetingRoutes) =
    MeetingRow(m, said ?: dayWord(m, now), to.notes, marks = words) {
        if (said != null && words.isNotEmpty()) to.said(m, words) else to.open(m)
    }

@Composable
private fun NoMeetings(chips: Set<String>, onChip: (String) -> Unit) = EmptyState(
    "No meetings match",
    action = if (chips.isEmpty()) {
        null
    } else {
        { Button("Clear filters", { chips.forEach(onChip) }) }
    }
)
