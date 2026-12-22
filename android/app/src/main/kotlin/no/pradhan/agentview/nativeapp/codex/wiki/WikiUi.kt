package no.pradhan.agentview.nativeapp.codex.wiki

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
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.plural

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
    onAsk: ((String) -> Unit)? = null,
    readOnly: Boolean = false,
    onTask: (Row) -> Unit = {},
    onMeeting: (Row) -> Unit = {}
) {
    val facts = remember(
        st.facts,
        page.profile,
    ) { st.facts.filter { it.profile == page.profile } }
    val groups = remember(facts, page.id, now / MINUTE_MS) { pageClaims(facts, page.id, now) }
    val mentionable = remember(st.items, st.meetings) { mentionables(st.items, st.meetings) }
    val mentions = remember(groups, mentionable, page.title) { claimMentions(groups, mentionable, page.title) }
    val older = remember(facts, page.id, now / MINUTE_MS) { olderClaims(facts, page.id, now) }
    val stat = remember(facts) { statsByPage(facts)[page.id] }
    var showOlder by rememberSaveable(page.key) { mutableStateOf(false) }
    val staleIds = remember(facts, page.id, now / MINUTE_MS) { staleIds(facts, page.id, now) }
    var renaming by rememberSaveable(page.key) { mutableStateOf(false) }
    var asking by rememberSaveable(page.key) { mutableStateOf(false) }
    val proposed = remember(facts, page.id) { pageProposals(facts, page.id) }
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
                page, groups, stat, now, readOnly, profile, actions, proposed, decided,
                onAsk?.let { {
                    asking = true
                }
                },
                { renaming = true }, onReview, onBack,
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
                    action = if (readOnly || open.size < 2) {
                        null
                    } else {
                        (
                            {
                                Button(
                                    "Approve ${open.size}",
                                    { review.approve(open) },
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
                    stale = it.fact.id in staleIds,
                    flash = it.fact.id == flash,
                    mentions = mentions[it.fact.key].orEmpty(),
                    onTask = onTask,
                    onMeeting = onMeeting
                )
            }
        }
        olderSection(
            older,
            older.count { it.id in staleIds },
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
                EmptyState(
                    "No claims yet",
                    "They appear here as meetings, Slack threads and issues mention $title",
                    icon = "book"
                )
            }
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}
