package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.bolded
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.search.parseQuery
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.stateLine

private const val PAGES_SHOWN = 5
private const val HITS_SHOWN = 20
private const val PAGE_TITLE_MAX = 120

// Where the Library's rows lead; ask sends a question to a new chat, null when it cannot.
class LibraryNav(
    val open: (Row) -> Unit,
    val claim: (Row) -> Unit,
    val review: () -> Unit,
    val ask: ((String) -> Unit)?
)

// The sheet the header's menus asked for.
class LibrarySheets(val shown: PageAsk?, val show: (PageAsk?) -> Unit)

private class LibraryRows(
    val pages: List<Row>,
    val facts: List<Row>,
    val notes: List<Row>,
    val sections: List<WikiSection>,
    val latest: Map<String?, Row>
)

@Composable
private fun rememberLibraryRows(st: CodexState, profile: String?): LibraryRows {
    val pages = remember(st.pages, profile) { st.pages.filter { matchesProfile(profile, it) } }
    val facts = remember(st.facts, profile) { st.facts.filter { matchesProfile(profile, it) } }
    val notes = remember(st.items, profile) {
        st.items.filter { !it.deleted && it.status == "note" && matchesProfile(profile, it) }
            .sortedByDescending { it.updatedAt }
    }
    return remember(pages, facts, notes) {
        LibraryRows(pages, facts, notes, wikiSections(pages), latestClaims(facts))
    }
}

// The Library: search, the claims that wait for review, and the pages by group. A search lists what it finds instead.
@Composable
fun WikiIndexPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    nav: LibraryNav,
    sheets: LibrarySheets,
    modifier: Modifier = Modifier
) {
    var query by rememberSaveable { mutableStateOf("") }
    var opened by rememberSaveable(query.isBlank()) { mutableStateOf(emptyList<String>()) }
    var note by remember { mutableStateOf<Row?>(null) }
    val rows = rememberLibraryRows(st, profile)
    val folds = Folds(opened) { opened += it }
    val found = remember(rows, query) { findInLibrary(rows, query) }
    val ask = nav.ask?.let { send -> { q: String -> send(wikiAskText(q, rows.pages, rows.facts, null, now)) } }
    LazyColumn(modifier.fillMaxWidth()) {
        item(key = "search") { SearchField(query, { query = it }, "Search the library") }
        if (query.isNotBlank()) {
            if (found.none) item(key = "nothing") { NothingFound(query, ask?.let { send -> { send(query.trim()) } }) }
            hitGroup("Pages", found.hits.pages, folds) { PageHit(it, query, found.words, nav.open) }
            hitGroup("Claims", found.hits.claims, folds) { ClaimHit(it, found, nav.claim) }
            hitGroup("Notes", found.notes, folds) { NoteRow(it, now, actions, readOnly) { n -> note = n } }
            hitGroup("Archived", found.archived, folds) { ArchivedRow(it, now, actions, readOnly, nav.open) }
        } else {
            reviewRow(reviewProposals(rows.facts), nav.review)
            pageSections(rows, folds, now, actions.takeUnless { readOnly }, nav.open)
        }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    LibrarySheet(rows, sheets, LibraryDo(actions, ask, nav.open), profile, now, readOnly) { note = it }
    note?.let { NoteSheet(it, actions) { note = null } }
}

// The groups that show all their rows.
private class Folds(private val opened: List<String>, val open: (String) -> Unit) {
    fun has(group: String) = group in opened
}

private class Found(
    val words: String,
    val hits: WikiHits,
    val titles: Map<String, String>,
    val notes: List<Row>,
    val archived: List<Row>
) {
    val none get() = hits.pages.isEmpty() && hits.claims.isEmpty() && notes.isEmpty() && archived.isEmpty()
}

private fun findInLibrary(rows: LibraryRows, query: String): Found {
    val words = queryWords(query)
    return Found(
        parseQuery(query).words.joinToString(" "),
        searchWiki(rows.pages, rows.facts, query),
        rows.pages.associate { it.id to pageTitle(it) },
        if (words.isEmpty()) emptyList() else rows.notes.filter { matchesWords(words, it.title, it.text) },
        searchArchived(rows.pages, query)
    )
}

private fun LazyListScope.reviewRow(waiting: List<Row>, onReview: () -> Unit) {
    if (waiting.isEmpty()) return
    item(key = "review") {
        ItemRow(
            "${plural(waiting.size, "claim")} to review",
            onReview,
            RowLead.None,
            line = waiting.first().str("text")
        )
    }
}

// The overview first, then each group. actions is null when nothing can be changed.
private fun LazyListScope.pageSections(
    rows: LibraryRows,
    folds: Folds,
    now: Long,
    actions: TaskActions?,
    onOpen: (Row) -> Unit
) {
    val overview = liveRows(rows.pages).firstOrNull { it.str("section") == "overview" }
    if (overview != null) {
        item(key = overview.key) {
            PageRow(overview, needsReview(overview, rows.facts), latestLine(rows, overview, now), null, onOpen)
        }
    }
    if (overview == null && rows.sections.isEmpty()) {
        item(key = "none") {
            EmptyState("No pages yet", small = false)
        }
    }
    rows.sections.forEach { s ->
        itemGroup(
            s.name,
            s.pages,
            { it.key },
            open = folds.has(s.name),
            onOpen = { folds.open(s.name) },
            limit = PAGES_SHOWN,
            start = Tokens.listPad
        ) { PageRow(it, needsReview(it, rows.facts), latestLine(rows, it, now), actions, onOpen) }
    }
}

// When a page last changed and its newest claim: "3 Dec · The gateway runs in prod".
private fun latestLine(rows: LibraryRows, page: Row, now: Long): String? {
    val f = rows.latest[page.id] ?: return null
    return "${shortDate(factTime(f), now)} · ${f.str("text").orEmpty().trim()}"
}

@Composable
private fun needsReview(page: Row, facts: List<Row>) = remember(page, facts) { pageNeedsReview(page, facts) }

@Composable
private fun PageRow(
    p: Row,
    review: Boolean,
    latest: String?,
    actions: TaskActions?,
    onOpen: (Row) -> Unit
) = ItemRow(
    pageTitle(p),
    { onOpen(p) },
    RowLead.None,
    line = if (review) stateLine("Needs review", av.needsYou, latest) else latest,
    menu = if (actions == null) {
        null
    } else {
        { close ->
            MenuItem("Archive", "archive", {
                close()
                actions.change(p, mapOf("state" to "retired"), "Archived ${pageTitle(p)}")
            }, danger = true)
        }
    }
)

private fun LazyListScope.hitGroup(title: String, rows: List<Row>, folds: Folds, row: @Composable (Row) -> Unit) =
    itemGroup(
        title,
        rows,
        { "$title:${it.key}" },
        open = folds.has(title),
        onOpen = { folds.open(title) },
        limit = HITS_SHOWN,
        start = Tokens.listPad,
        row = row
    )

@Composable
private fun PageHit(p: Row, query: String, words: String, onOpen: (Row) -> Unit) {
    val summary = wikiCardSummary(p, query)
    val line = if (summary.marked) summary.text?.let { bolded(it, words) } else summary.text
    ItemRow(bolded(pageTitle(p), words), { onOpen(p) }, RowLead.None, line = line)
}

@Composable
private fun ClaimHit(f: Row, found: Found, onClaim: (Row) -> Unit) = ItemRow(
    bolded(f.str("text").orEmpty(), found.words),
    { onClaim(f) },
    RowLead.None,
    line = f.str("page_id")?.let { found.titles[it] } ?: "Memory"
)

@Composable
private fun NothingFound(query: String, onAsk: (() -> Unit)?) = EmptyState(
    "Nothing matches “$query”",
    onAsk?.let { "Ask sends it to a new chat with every claim" },
    action = onAsk?.let { ask -> { Button("Ask the library", ask) } }
)

// What the sheets can do.
private class LibraryDo(val actions: TaskActions, val ask: ((String) -> Unit)?, val open: (Row) -> Unit)

@Composable
private fun LibrarySheet(
    rows: LibraryRows,
    sheets: LibrarySheets,
    to: LibraryDo,
    profile: String?,
    now: Long,
    readOnly: Boolean,
    onNote: (Row) -> Unit
) {
    val close = { sheets.show(null) }
    val target = proposalProfile(null, profile)
    when (sheets.shown) {
        PageAsk.NewPage -> TextDialog("New page", "", "Create", { title ->
            newPage(title, "Pages", nextPageSort(rows.sections), target, System.currentTimeMillis())?.let {
                to.actions.create(it, "Page created")
                to.open(it)
            }
        }, close, maxLength = PAGE_TITLE_MAX)
        PageAsk.ProposeClaim -> ProposeSheet(null, profile, to.actions, close)
        PageAsk.Notes -> NotesSheet(rows.notes, now, to.actions, target, readOnly, close, onNote)
        PageAsk.AskLibrary ->
            to.ask?.let { ClaimTextSheet("Ask", "", "Ask", close, "Ask the library", onSave = it) }
        PageAsk.NewRoutine, null -> {}
    }
}
