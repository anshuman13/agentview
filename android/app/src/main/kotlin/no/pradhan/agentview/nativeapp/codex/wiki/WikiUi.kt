package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.plural
import androidx.compose.foundation.layout.Row as LayoutRow

// Which sheet or dialog the wiki index has open; at most one at a time.
private enum class IndexSheet { Ask, Create, Feed, Archived, Notes }

@Composable
fun WikiIndexPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    onOpen: (Row) -> Unit,
    onClaim: (Row) -> Unit,
    onReview: () -> Unit,
    onMemory: () -> Unit,
    onAsk: ((String) -> Unit)?
) {
    var query by rememberSaveable { mutableStateOf("") }
    val pages = remember(st.pages, profile) { st.pages.filter { matchesProfile(profile, it) } }
    val facts = remember(st.facts, profile) { st.facts.filter { matchesProfile(profile, it) } }
    val overview = remember(pages) { liveRows(pages).firstOrNull { it.str("section") == "overview" } }
    val sections = remember(pages) { wikiSections(pages) }
    val stats = remember(facts) { statsByPage(facts) }
    val hits = remember(pages, facts, query) { searchWiki(pages, facts, query) }
    val titles = remember(pages) { pages.associate { it.id to pageTitle(it) } }
    val meetings = remember(st.meetings, profile) { st.meetings.filter { matchesProfile(profile, it) } }
    val stale = remember(pages, facts, meetings, now / MINUTE_MS) { staleFacts(facts, pages, meetings, now) }
    val drift = remember(pages, facts, meetings, now / MINUTE_MS) { driftFacts(facts, pages, meetings, now) }
    var lookOpen by remember { mutableStateOf(false) }
    var allStale by rememberSaveable { mutableStateOf(false) }
    var allDrift by rememberSaveable { mutableStateOf(false) }
    var sheet by remember { mutableStateOf<IndexSheet?>(null) }
    val archived = remember(pages) { archivedPages(pages) }
    LaunchedEffect(archived.isEmpty()) { if (archived.isEmpty() && sheet == IndexSheet.Archived) sheet = null }
    var claimsShown by rememberSaveable(query) { mutableStateOf(CLAIMS_SHOWN) }
    var note by remember { mutableStateOf<Row?>(null) }
    val notes = remember(st.items, profile) { split(st.items, profile, now).notes }
    val noteHits = remember(
        notes,
        query
    ) { queryWords(query).let { w -> notes.filter { matchesWords(w, it.title, it.text) } } }
    val waiting = remember(facts) { proposals(facts).size }
    val askWiki = onAsk?.let { ask -> { q: String -> ask(wikiAskText(q, pages, facts, null, now)) } }
    LazyColumn(Modifier.fillMaxWidth()) {
        item {
            LayoutRow(
                Modifier.padding(top = Tokens.sp4, end = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                SearchField(query, { query = it }, "Search the wiki", Modifier.weight(1f))
                IconBtn("history", "Feed", { sheet = IndexSheet.Feed })
                IconBtn("note", "Notes", { sheet = IndexSheet.Notes })
                if (onAsk != null) IconBtn("sparkle", "Ask", { sheet = IndexSheet.Ask })
            }
        }
        if (query.isNotBlank()) {
            wikiSearchSection(
                query, hits, titles, claimsShown, {
                    claimsShown += CLAIMS_SHOWN
                }, noteHits, now, actions, readOnly, onOpen, onClaim, { note = it },
                askWiki?.let { ask -> { ask(query.trim()) } }
            )
            return@LazyColumn
        }
        if (!readOnly) {
            item {
                LayoutRow(
                    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                ) {
                    ProposeClaim(null, profile, actions)
                    Button("New page", { sheet = IndexSheet.Create }, variant = ButtonVariant.Plain, icon = "add")
                }
            }
        }
        if (waiting > 0) {
            item {
                Group(
                    Modifier.padding(top = Tokens.sp4)
                ) { ListRow("${plural(waiting, "claim")} to review", onClick = onReview, trailing = { Chevron() }) }
            }
        }
        item {
            Group(
                Modifier.padding(top = Tokens.sp4)
            ) {
                ListRow(
                    "Memory",
                    plural(stats[null]?.claims ?: 0, "claim"),
                    onClick = onMemory,
                    trailing = { Chevron() }
                )
            }
        }
        needsLookSection(
            stale, drift, titles, now,
            LookOpen(
                lookOpen,
                allStale,
                allDrift
            ),
            { lookOpen = !lookOpen }, { allStale = true }, { allDrift = true }, actions, onClaim
        )
        pageSections(overview, sections, facts, readOnly, actions, onOpen) { sheet = IndexSheet.Create }
        if (archived.isNotEmpty()) {
            item {
                Group(
                    Modifier.padding(top = Tokens.sp4)
                ) {
                    ListRow(
                        "Archived pages",
                        trailing = { Chevron("${archived.size}") },
                        onClick = { sheet = IndexSheet.Archived }
                    )
                }
            }
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    val close = { sheet = null }
    when (sheet) {
        IndexSheet.Create -> TextDialog("New page", "", "Create", { title ->
            newPage(
                title,
                "Pages",
                nextPageSort(sections),
                proposalProfile(null, profile),
                System.currentTimeMillis()
            )?.let {
                actions.create(it, "Page created")
                onOpen(it)
            }
        }, close, maxLength = 120)
        IndexSheet.Feed -> FeedSheet(facts, pages, now, close) {
            close()
            onClaim(it)
        }
        IndexSheet.Archived -> ArchivedSheet(archived, now, actions, readOnly, close)
        IndexSheet.Notes -> NotesSheet(
            notes,
            now,
            actions,
            proposalProfile(null, profile),
            readOnly,
            close
        ) { note = it }
        IndexSheet.Ask -> if (askWiki != null) ClaimTextSheet("Ask", "", "Ask", close, "Ask the wiki", onSave = askWiki)
        null -> {}
    }
    note?.let { NoteSheet(it, actions) { note = null } }
}

private const val FLASH_MS = 1600L

@Composable
fun WikiPageView(
    st: CodexState,
    page: Row,
    profile: String?,
    now: Long,
    actions: TaskActions,
    review: ReviewOps,
    onReview: () -> Unit,
    onBack: () -> Unit,
    onOpenChat: (String) -> Unit,
    anchor: String? = null,
    onRemember: ((String) -> Unit)? = null,
    onAsk: ((String) -> Unit)? = null,
    readOnly: Boolean = false,
    onTask: (Row) -> Unit = {},
    onMeeting: (Row) -> Unit = {}
) {
    val memory = page.id == MEMORY
    val pid = if (memory) null else page.id
    val facts = remember(
        st.facts,
        page.profile,
        profile,
        memory
    ) { st.facts.filter { if (memory) matchesProfile(profile, it) else it.profile == page.profile } }
    val groups = remember(facts, pid, now / MINUTE_MS) { pageClaims(facts, pid, now) }
    val mentionable = remember(st.items, st.meetings) { mentionables(st.items, st.meetings) }
    val mentions = remember(groups, mentionable, page.title) { claimMentions(groups, mentionable, page.title, memory) }
    val older = remember(facts, pid, now / MINUTE_MS) { olderClaims(facts, pid, now) }
    val stat = remember(facts) { statsByPage(facts)[pid] }
    var showOlder by rememberSaveable(page.key) { mutableStateOf(false) }
    val ungiven = remember(facts, memory, now / MINUTE_MS) {
        if (memory) ungivenPreferences(facts, now) else emptySet()
    }
    val staleIds = staleIdsOf(older)
    var renaming by rememberSaveable(page.key) { mutableStateOf(false) }
    var asking by rememberSaveable(page.key) { mutableStateOf(false) }
    val proposed = remember(facts, pid) { pageProposals(facts, pid) }
    var decided by remember(page.key) { mutableStateOf<String?>(null) }
    var rejecting by remember(page.key) { mutableStateOf(false) }
    val title = pageTitle(page)
    if (renaming) {
        TextDialog(
            "Rename page",
            title,
            "Save",
            { t -> editedClaimText(page.title, t)?.let { actions.change(page, mapOf("title" to it), "Renamed") } },
            { renaming = false },
            maxLength = 120
        )
    }
    if (rejecting) {
        ConfirmDialog(
            "Reject ${plural(proposed.size, "claim")}?",
            title,
            "Reject all",
            {
                review.reject(proposed)
                decided = "Rejected ${plural(proposed.size, "claim")}"
            }
        ) { rejecting = false }
    }
    if (asking && onAsk != null) {
        ClaimTextSheet(
            "Ask",
            "",
            "Ask",
            { asking = false },
            "Ask about $title"
        ) { q -> onAsk(wikiAskText(q, st.pages, facts, page.id, now)) }
    }
    val listState = rememberLazyListState()
    var seek by remember(page.key, anchor) { mutableStateOf(anchor) }
    var flash by remember(page.key, anchor) { mutableStateOf<String?>(null) }
    // Opens Older when the claim is in it, then scrolls to the claim; an anchor that names no claim on the page leaves
    // it at the top.
    LaunchedEffect(seek, showOlder) {
        val id = seek ?: return@LaunchedEffect
        val spot = claimItemIndex(groups, older, showOlder, id)
        if (spot?.openOlder == true) {
            showOlder = true
            return@LaunchedEffect
        }
        seek = null
        if (spot == null) return@LaunchedEffect
        flash = id
        listState.scrollToItem(spot.index)
    }
    LaunchedEffect(flash) {
        if (flash != null) {
            delay(FLASH_MS)
            flash = null
        }
    }
    LazyColumn(Modifier.fillMaxWidth(), listState) {
        item {
            WikiPageHead(
                page, groups, stat, now, memory, readOnly, profile, actions, proposed, decided,
                onAsk?.let { {
                    asking = true
                }
                },
                { renaming = true }, onReview, onBack, onRemember,
                { rejecting = true }
            ) {
                review.approve(
                    proposed
                )
                decided = "Approved ${plural(proposed.size, "claim")}"
            }
        }
        groups.forEach { g ->
            val open = openProposals(g)
            item {
                SectionHeader(
                    g.heading,
                    g.claims.size.toString(),
                    serif = true,
                    action = if (readOnly || open.size < 2) {
                        null
                    } else {
                        (
                            {
                                Button(
                                    "Approve ${open.size}",
                                    { review.approve(open) },
                                    variant = ButtonVariant.Plain,
                                    size = ButtonSize.Sm
                                )
                            }
                            )
                    }
                )
            }
            lazyGroup(
                g.claims,
                key = { it.fact.key }
            ) {
                ClaimRow(
                    it,
                    now,
                    actions,
                    review,
                    title,
                    onOpenChat,
                    ungiven = it.fact.key in ungiven,
                    flash = it.fact.id == flash,
                    mentions = mentions[it.fact.key].orEmpty(),
                    onTask = onTask,
                    onMeeting = onMeeting
                )
            }
        }
        olderSection(
            older,
            staleIds,
            showOlder,
            { showOlder = !showOlder }
        ) {
            ClaimRow(
                Claim(it, emptyList()),
                now,
                actions,
                review,
                title,
                onOpenChat,
                stale = it.id in staleIds,
                flash = it.id == flash
            )
        }
        if (groups.isEmpty() && older.isEmpty()) {
            item {
                if (memory) {
                    EmptyState(
                        "Nothing remembered yet",
                        "Use Remember to add one",
                        icon = "book",
                        hue = av.cKnowledge
                    )
                } else {
                    EmptyState(
                        "No claims yet",
                        "They appear here as meetings, Slack threads and issues mention $title",
                        icon = "book",
                        hue = av.cKnowledge
                    )
                }
            }
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}
