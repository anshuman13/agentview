package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.OVERDUE
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.overview.searchAll
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.overview.transcriptHits
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberSettled

private const val RECENT_SAVE_MS = 2000L
private const val ALL = "all"
private val SHOW_FILTERS = listOf(ALL, WORK, PERSONAL)

private fun showLabel(filter: String) = if (filter == ALL) "All" else profileLabel(filter)

// The words of the Search page and its scope chip, kept while a hit is open over it.
internal class SearchWords(queryS: MutableState<String>, scopeS: MutableState<String>) {
    var query by queryS
    var scope by scopeS

    fun ask(words: String) {
        query = words
        if (words.isBlank()) scope = ALL
    }
}

// What the last searches were on this phone.
internal class SearchMemory(val recent: SearchRecent, val keep: (SearchRecent) -> Unit)

// The work, personal or both that all of Codex shows, and its change.
internal class SearchShow(val filter: String, val set: (String) -> Unit) {
    val profile get() = filter.takeIf { it != ALL }
}

// Where a hit goes.
internal class SearchLinks(val task: (Row) -> Unit, val meeting: (Row) -> Unit, val route: (String) -> Unit)

// Personal only under Show All, then the task state (Overdue in the error colour), then the snippet.
@Composable
private fun hitMeta(h: Hit, all: Boolean, mark: String) = buildAnnotatedString {
    hitParts(h, all).forEachIndexed { i, p ->
        if (i > 0) append(" · ")
        if (p == OVERDUE && p == h.state) {
            withStyle(SpanStyle(color = av.err)) { append(p) }
        } else if (p == h.snippet) {
            append(bolded(p, mark))
        } else {
            append(p)
        }
    }
}

private val FILTER_TOKEN = Regex("""(?<!\S)(is:|due:|@|#)\S+""", RegexOption.IGNORE_CASE)

// A recent query with its filter tokens (is:, due:, @, #) heavier than its words.
internal fun queryTitle(q: String) = buildAnnotatedString {
    append(q)
    FILTER_TOKEN.findAll(q).forEach {
        addStyle(SpanStyle(fontWeight = FontWeight.Medium), it.range.first, it.range.last + 1)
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
private fun rememberGroups(
    st: CodexState,
    profile: String?,
    settled: String,
    findSaid: suspend (String, String?) -> List<TranscriptHit>
): List<ScopeGroup> {
    val hits = remember(st.items, st.meetings, st.pages, st.facts, st.jobs, profile, settled) {
        searchAll(st, settled, profile)
    }
    val plain = remember(settled) { searchPlain(settled) }
    val said by produceState(emptyList<TranscriptHit>(), plain, profile) {
        value = emptyList()
        if (plain.isNotBlank()) value = runCatching { findSaid(plain, profile) }.getOrDefault(emptyList())
    }
    val transcripts = remember(st.meetings, said, profile, settled) {
        transcriptHits(st.meetings, said, profile, parseQuery(settled).people)
    }
    return listOf(
        ScopeGroup("tasks", "Tasks and notes", hits.tasks),
        ScopeGroup("meetings", "Meetings", hits.meetings),
        ScopeGroup("transcripts", "Transcripts", transcripts),
        ScopeGroup("wiki", "Library", hits.wiki),
        ScopeGroup("jobs", "Routines", hits.jobs)
    )
}

// The key a hit is remembered by among the last opened; a claim counts as its page.
private fun openedKey(group: String, h: Hit): String? = when (group) {
    "tasks" -> "task:${h.row.key}"
    "meetings", "transcripts" -> "meeting:${h.row.key}"
    "jobs" -> "job:${h.row.key}"
    else -> if (h.row.table == "pages") {
        "wiki:${h.row.key}"
    } else {
        h.row.str("page_id")?.ifEmpty { null }?.let { "wiki:${h.row.profile}:$it" }
    }
}

// A search that found something is kept once you stop typing.
@Composable
private fun KeepSearch(memory: SearchMemory, settled: String, total: Int) {
    val latest by rememberUpdatedState(memory)
    LaunchedEffect(settled, total) {
        if (total > 0) {
            delay(RECENT_SAVE_MS)
            latest.keep(latest.recent.copy(queries = rememberQuery(latest.recent.queries, settled)))
        }
    }
}

// Search over all of Codex as you type. Before that it has the filters and the last searches.
@Composable
internal fun SearchPage(
    st: CodexState,
    show: SearchShow,
    words: SearchWords,
    memory: SearchMemory,
    links: SearchLinks,
    findSaid: suspend (String, String?) -> List<TranscriptHit>
) {
    val query = words.query
    val settled = rememberSettled(query)
    val groups = rememberGroups(st, show.profile, settled, findSaid)
    val plain = remember(settled) { searchPlain(settled) }
    val inScope = shownScope(groups, words.scope)
    val total = groups.sumOf { it.hits.size }
    KeepSearch(memory, settled, total)

    // Opens a hit and keeps it and the words among the last ones.
    val open = { group: String, h: Hit ->
        val r = memory.recent
        val opened = openedKey(group, h)?.let { rememberOpen(r.opened, it) } ?: r.opened
        memory.keep(SearchRecent(rememberQuery(r.queries, query), opened))
        when (group) {
            "tasks" -> links.task(h.row)
            "meetings" -> links.meeting(h.row)
            "transcripts" -> links.route(saidRoute(h.row.key, settled))
            else -> h.route?.let(links.route)
        }
        Unit
    }
    var all by rememberSaveable { mutableStateOf(false) }
    val opened = remember(memory.recent.opened, st.items, st.meetings, st.pages, st.jobs, show.profile) {
        openedHits(memory.recent.opened, st, show.profile)
    }
    var shown by remember(settled, words.scope) { mutableIntStateOf(SCOPE_PAGE) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        item(key = "search") { SearchField(query, words::ask, "Search tasks, meetings and more") }
        item(key = "show") { ShowRow(show) }
        if (query.isBlank() || filterChipsShown(inScope, total)) {
            item(key = "chips") { TaskChips(query, words::ask) }
        }
        if (query.isBlank()) {
            lastSearches(memory, words::ask)
            lastOpened(opened, show.profile == null, all, { all = !all }, open)
            return@LazyColumn
        }
        val scoped = Scoped(groups, inScope) { words.scope = it }
        scopeRow(scoped)
        found(scoped, shown, { shown += SCOPE_PAGE }) { g, h -> HitRow(h, show.profile == null, plain) { open(g, h) } }
        if (total == 0 && settled == query) item(key = "none") { EmptyState("No matches") }
    }
}

// What was found, the scope that shows of it and the pick of another.
private class Scoped(val groups: List<ScopeGroup>, val scope: String, val pick: (String) -> Unit)

private fun LazyListScope.scopeRow(found: Scoped) {
    if (found.groups.all { it.hits.isEmpty() }) return
    item(key = "scopes") {
        ChipRow {
            scopeChips(found.groups).forEach { (k, label) -> Chip(label, { found.pick(k) }, on = found.scope == k) }
        }
    }
}

private fun LazyListScope.found(
    found: Scoped,
    shown: Int,
    onMore: () -> Unit,
    row: @Composable (String, Hit) -> Unit
) = scopeHits(found.groups, found.scope, shown).forEach { (g, rows) ->
    item(key = "head:${g.key}") { GroupHeading(g.label) }
    items(rows) { row(g.key, it) }
    val left = g.hits.size - rows.size
    if (left > 0) {
        item(key = "more:${g.key}") {
            MoreRow("Show $left more", { if (found.scope == ALL) found.pick(g.key) else onMore() })
        }
    }
}

private fun LazyListScope.lastSearches(memory: SearchMemory, onQuery: (String) -> Unit) {
    val queries = memory.recent.queries
    if (queries.isEmpty()) return
    item(key = "recent") { GroupHeading("Recent searches") }
    items(queries, key = { "recent-$it" }) { q -> ItemRow(queryTitle(q), { onQuery(q) }, RowLead.Blank) }
    item(key = "clear") { MoreRow("Clear recent searches", { memory.keep(clearQueries(memory.recent)) }) }
}

// The groups of the kinds that openedHits names.
private val OPENED_GROUP = mapOf("task" to "tasks", "meeting" to "meetings", "wiki" to "wiki", "job" to "jobs")

private fun LazyListScope.lastOpened(
    opened: List<Pair<String, Hit>>,
    profiles: Boolean,
    all: Boolean,
    onAll: () -> Unit,
    open: (String, Hit) -> Unit
) {
    if (opened.isEmpty()) return
    item(key = "opened") { MoreRow(if (all) "Hide recently opened" else "Show recently opened", onAll) }
    if (!all) return
    items(opened, key = { (kind, h) -> "opened-$kind:${h.row.key}" }) { (kind, h) ->
        HitRow(h, profiles, "") { open(OPENED_GROUP.getValue(kind), h) }
    }
}

@Composable
private fun HitRow(h: Hit, all: Boolean, plain: String, onOpen: () -> Unit) {
    val muted = av.fgMuted
    val title = buildAnnotatedString {
        if (h.done) withStyle(SpanStyle(muted)) { append(bolded(h.title, plain)) } else append(bolded(h.title, plain))
    }
    ItemRow(title, onOpen, RowLead.None, line = hitMeta(h, all, plain).takeIf { it.isNotEmpty() })
}

// What all of Codex shows: work, personal or both.
@Composable
private fun ShowRow(show: SearchShow) = Box {
    var picking by remember { mutableStateOf(false) }
    FactRow("Show", showLabel(show.filter), leads = true, onClick = { picking = true })
    Menu(picking, { picking = false }) {
        SHOW_FILTERS.forEach { f ->
            MenuItem(showLabel(f), "", {
                picking = false
                show.set(f)
            }, checked = f == show.filter)
        }
    }
}
