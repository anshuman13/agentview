package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.overview.searchAll
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.overview.transcriptHits
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberSettled

private const val RECENT_SAVE_MS = 2000L

// Profile only under Show All, then the task state (Overdue in the error colour), then the snippet.
@Composable
private fun hitMeta(h: Hit, all: Boolean, mark: String) = buildAnnotatedString {
    hitParts(h, all).forEachIndexed { i, p ->
        if (i > 0) append(" · ")
        if (p == "Overdue" && p == h.state) {
            withStyle(
                SpanStyle(color = av.err)
            ) { append(p) }
        } else if (p == h.snippet) append(bolded(p, mark)) else append(p)
    }
}

// A recent query with its filter tokens (is:, due:, @, #) in the accent colour (web .sr-tok).
@Composable
internal fun queryTitle(q: String) = buildAnnotatedString {
    Regex(
        """\s+|\S+"""
    ).findAll(
        q
    ).forEach { m ->
        if (Regex(
                """^(is:|due:|@|#)\S""",
                RegexOption.IGNORE_CASE
            ).containsMatchIn(m.value)
        ) {
            withStyle(SpanStyle(color = av.accent)) { append(m.value) }
        } else {
            append(m.value)
        }
    }
}

// web TaskChips: the filter chips, on when the token is in the query; a tap adds or removes it.
@Composable
internal fun TaskChips(query: String, onChange: (String) -> Unit) {
    ChipRow {
        TASK_CHIPS.forEach { (token, label) ->
            Chip(
                label,
                { onChange(toggleToken(query, token)) },
                on = hasToken(query, token)
            )
        }
    }
}

@Composable
internal fun SearchPage(
    st: CodexState,
    profile: String?,
    query: String,
    onQuery: (String) -> Unit,
    scope: String,
    onScope: (String) -> Unit,
    onOpen: (Row) -> Unit,
    onMeeting: (Row) -> Unit,
    onRoute: (String) -> Unit,
    findSaid: suspend (String, String?) -> List<TranscriptHit>,
    recent: SearchRecent,
    onRecent: (SearchRecent) -> Unit
) {
    val settled = rememberSettled(query)
    val hits = remember(
        st.items,
        st.meetings,
        st.pages,
        st.facts,
        st.jobs,
        profile,
        settled
    ) { searchAll(st, settled, profile) }
    val plain = remember(settled) { parseQuery(settled).words.joinToString(" ") }
    val said by produceState(emptyList<TranscriptHit>(), plain, profile) {
        value = emptyList()
        if (plain.isNotBlank()) value = runCatching { findSaid(plain, profile) }.getOrDefault(emptyList())
    }
    val transcripts = remember(
        st.meetings,
        said,
        profile,
        settled
    ) { transcriptHits(st.meetings, said, profile, parseQuery(settled).people) }
    val groups = listOf(
        ScopeGroup("tasks", "Tasks and notes", hits.tasks),
        ScopeGroup("meetings", "Meetings", hits.meetings),
        ScopeGroup("transcripts", "Transcripts", transcripts),
        ScopeGroup("wiki", "Library", hits.wiki),
        ScopeGroup("jobs", "Routines", hits.jobs),
    )
    val inScope = shownScope(groups, scope)

    fun note(kind: String, key: String?) = onRecent(
        SearchRecent(
            rememberQuery(recent.queries, query),
            key?.let { rememberOpen(recent.opened, "$kind:$it") } ?: recent.opened
        )
    )
    val latest by rememberUpdatedState(recent)
    LaunchedEffect(
        settled,
        hits.total
    ) {
        if (hits.total > 0) {
            delay(RECENT_SAVE_MS)
            onRecent(latest.copy(queries = rememberQuery(latest.queries, settled)))
        }
    }
    val open = mapOf<String, (Hit) -> Unit>(
        "tasks" to {
            note("task", it.row.key)
            onOpen(it.row)
        },
        "meetings" to {
            note("meeting", it.row.key)
            onMeeting(it.row)
        },
        "transcripts" to {
            note("meeting", it.row.key)
            onRoute(saidRoute(it.row.key, settled))
        },
        "wiki" to { h ->
            note(
                "wiki",
                if (h.row.table == "pages") {
                    h.row.key
                } else {
                    h.row.str("page_id")?.ifEmpty {
                        null
                    }?.let { "${h.row.profile}:$it" }
                }
            )
            h.route?.let(onRoute)
        },
        "jobs" to { h ->
            note("job", h.row.key)
            h.route?.let(onRoute)
        },
    )
    val opened = remember(
        recent.opened,
        st.items,
        st.meetings,
        st.pages,
        st.jobs,
        profile,
        query.isBlank()
    ) { if (query.isBlank()) openedHits(recent.opened, st, profile) else emptyList() }
    var shown by remember(settled, scope) { mutableIntStateOf(SCOPE_PAGE) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SearchField(query, onQuery, "Search tasks, meetings and more") }
        if (query.isBlank()) {
            item { TaskChips(query, onQuery) }
            if (recent.queries.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Recent searches"
                    ) {
                        Button(
                            "Clear",
                            { onRecent(clearQueries(recent)) },
                            size = ButtonSize.Sm
                        )
                    }
                }
                item {
                    Group {
                        recent.queries.forEachIndexed { i, q ->
                            if (i > 0) Hairline()
                            ListRow(
                                queryTitle(q),
                                leading = { AvIcon("history", null, tint = av.fgMuted) },
                                onClick = { onQuery(q) }
                            )
                        }
                    }
                }
            }
            if (opened.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Recently opened"
                    ) {
                        Button(
                            "Clear",
                            { onRecent(recent.copy(opened = emptyList())) },
                            size = ButtonSize.Sm
                        )
                    }
                }
                item {
                    Group {
                        opened.forEachIndexed { i, (kind, h) ->
                            if (i > 0) Hairline()
                            ListRow(
                                h.title,
                                hitMeta(
                                    h,
                                    profile == null,
                                    ""
                                ),
                                muted = h.done,
                                clamp = ROW_TITLE_LINES,
                                onClick = {
                                    note(kind, h.row.key)
                                    when (kind) { "task" -> onOpen(
                                        h.row
                                    )
                                        "meeting" -> onMeeting(h.row)
                                        else -> h.route?.let(onRoute) }
                                }
                            )
                        }
                    }
                }
            }
            return@LazyColumn
        }
        item {
            ChipRow {
                scopeChips(groups).forEach { (k, label, n) -> Chip("$label $n", { onScope(k) }, on = inScope == k) }
            }
        }
        if (filterChipsShown(inScope, groups.sumOf { it.hits.size })) item { TaskChips(query, onQuery) }
        scopeHits(groups, inScope, shown).forEach { (g, rows) ->
            item { SectionHeader(g.label, g.hits.size.toString()) }
            item {
                Group {
                    rows.forEachIndexed { i, h ->
                        if (i > 0) Hairline()
                        ListRow(
                            bolded(h.title, plain),
                            hitMeta(h, profile == null, plain),
                            muted = h.done,
                            clamp = ROW_TITLE_LINES,
                            onClick = { open.getValue(g.key)(h) }
                        )
                    }
                }
            }
            val left = g.hits.size - rows.size
            if (left > 0) {
                item {
                    if (inScope == "all") {
                        ShowAll(g.hits.size, { onScope(g.key) })
                    } else {
                        Button(
                            "Show more ($left)",
                            { shown += SCOPE_PAGE },
                            Modifier.padding(start = Tokens.listPad),
                            size = ButtonSize.Sm
                        )
                    }
                }
            }
        }
        if (query.isNotBlank() && hits.total == 0 && transcripts.isEmpty()) {
            item {
                EmptyState(
                    "No matches",
                    icon = "search"
                )
            }
        }
    }
}
