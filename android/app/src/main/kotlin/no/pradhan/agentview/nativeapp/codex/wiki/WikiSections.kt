package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.bolded
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.parseQuery
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalRowEnd
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SerifTitle
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import androidx.compose.foundation.layout.Row as LayoutRow

private const val LOOK_SHOWN = 3
private const val SUMMARY_LINES = 3

internal const val CLAIMS_SHOWN = 50

// Search results on the wiki index: Pages, Claims (50 at a time) and Notes, or an empty state with Ask.
internal fun LazyListScope.wikiSearchSection(
    query: String,
    hits: WikiHits,
    titles: Map<String, String>,
    claimsShown: Int,
    onMoreClaims: () -> Unit,
    noteHits: List<Row>,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    onOpen: (Row) -> Unit,
    onClaim: (Row) -> Unit,
    onNote: (Row) -> Unit,
    onAsk: (() -> Unit)?
) {
    val plain = parseQuery(query).words.joinToString(" ")
    if (hits.pages.isEmpty() && hits.claims.isEmpty()) {
        item {
            EmptyState(
                "Nothing in the wiki matches “$query”",
                onAsk?.let { "Ask sends it to a new chat with every claim" },
                icon = "search",
                action = onAsk?.let { ask -> { Button("Ask the wiki", ask, size = ButtonSize.Sm) } }
            )
        }
    }
    if (hits.pages.isNotEmpty()) {
        item { SectionHeader("Pages", hits.pages.size.toString()) }
        item {
            Group {
                hits.pages.forEachIndexed { i, p ->
                    if (i > 0) Hairline()
                    ListRow(
                        bolded(pageTitle(p), plain),
                        wikiCardSummary(p, query).let { c ->
                            c.text?.let {
                                if (c.marked) bolded(it, plain) else it
                            }
                        },
                        onClick = { onOpen(p) }
                    )
                }
            }
        }
    }
    if (hits.claims.isNotEmpty()) {
        item { SectionHeader("Claims", hits.claims.size.toString()) }
        item {
            Group {
                hits.claims.take(claimsShown).forEachIndexed { i, f ->
                    if (i > 0) Hairline()
                    ListRow(
                        bolded(f.str("text") ?: "", plain),
                        f.str("page_id")?.let { titles[it] } ?: "Memory",
                        onClick = { onClaim(f) }
                    )
                }
            }
        }
        val left = hits.claims.size - claimsShown
        if (left > 0) {
            item {
                Button(
                    "Show more ($left)",
                    onMoreClaims,
                    Modifier.padding(start = Tokens.listPad),
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm
                )
            }
        }
    }
    if (noteHits.isNotEmpty()) {
        item { SectionHeader("Notes", noteHits.size.toString()) }
        lazyGroup(noteHits, key = { "note:${it.key}" }) { NoteRow(it, now, actions, readOnly, onNote) }
    }
}

// Which parts of Needs a look are open: the section, and all stale or all drifting claims instead of the first 3.
internal class LookOpen(val open: Boolean, val allStale: Boolean, val allDrift: Boolean)

// Needs a look: claims gone stale (Confirm or Retire) and claims a later decision may have changed.
internal fun LazyListScope.needsLookSection(
    stale: List<Row>,
    drift: List<Drift>,
    titles: Map<String, String>,
    now: Long,
    look: LookOpen,
    onToggle: () -> Unit,
    onAllStale: () -> Unit,
    onAllDrift: () -> Unit,
    actions: TaskActions,
    onClaim: (Row) -> Unit
) {
    if (stale.isNotEmpty() || drift.isNotEmpty()) {
        item {
            SectionHeader("Needs a look", (stale.size + drift.size).toString(), look.open, onToggle)
        }
    }
    if (look.open && stale.isNotEmpty()) {
        item { SectionHeader("Stale", stale.size.toString()) }
        lazyGroup(if (look.allStale) stale else stale.take(LOOK_SHOWN), key = { "stale:${it.key}" }) { f ->
            ListRow(
                f.str("text") ?: "",
                staleMeta(f, titles[f.str("page_id")], now),
                onClick = { onClaim(f) },
                trailing = {
                    Button(
                        "Confirm",
                        { actions.confirmClaim(f) },
                        variant = ButtonVariant.Tinted,
                        size = ButtonSize.Sm
                    )
                },
                menu = { dismiss ->
                    MenuItem("Retire", "archive", {
                        dismiss()
                        actions.retireClaim(f)
                    }, danger = true)
                }
            )
        }
        if (!look.allStale && stale.size > LOOK_SHOWN) {
            item {
                ShowAll(stale.size, onAllStale)
            }
        }
    }
    if (look.open && drift.isNotEmpty()) {
        item { SectionHeader("Maybe changed", drift.size.toString()) }
        lazyGroup(if (look.allDrift) drift else drift.take(LOOK_SHOWN), key = { "drift:${it.fact.key}" }) { r ->
            ListRow(
                r.fact.str("text") ?: "",
                driftMeta(r, titles[r.fact.str("page_id")], now),
                onClick = { onClaim(r.fact) }
            )
        }
        if (!look.allDrift && drift.size > LOOK_SHOWN) {
            item {
                ShowAll(drift.size, onAllDrift)
            }
        }
    }
}

// The overview page, then each section's pages with a Needs review badge and Open/Archive menu.
internal fun LazyListScope.pageSections(
    overview: Row?,
    sections: List<WikiSection>,
    facts: List<Row>,
    readOnly: Boolean,
    actions: TaskActions,
    onOpen: (Row) -> Unit,
    onCreate: () -> Unit
) {
    overview?.let { o ->
        item {
            Group(Modifier.padding(top = Tokens.sp4)) {
                ListRow(pageTitle(o), o.str("summary")?.let { firstLine(it) }, onClick = { onOpen(o) })
            }
        }
    }
    if (sections.isEmpty() && overview == null) {
        item {
            EmptyState(
                "No pages yet",
                icon = "book",
                hue = av.cKnowledge,
                action = if (readOnly) {
                    null
                } else {
                    (
                        {
                            Button("New page", onCreate, variant = ButtonVariant.Tinted)
                        }
                        )
                }
            )
        }
    }
    sections.forEach { s ->
        item { SectionHeader(s.name, s.pages.size.toString()) }
        item {
            Group {
                s.pages.forEachIndexed { i, p ->
                    if (i > 0) Hairline()
                    ListRow(
                        pageTitle(p),
                        leading = { PageTile(p) },
                        onClick = { onOpen(p) },
                        state = if (pageNeedsReview(p, facts)) ({ Badge("Needs review", BadgeTone.Waiting) }) else null,
                        menu = { dismiss ->
                            MenuItem("Open", "file", {
                                dismiss()
                                onOpen(p)
                            })
                            MenuSeparator()
                            MenuItem("Archive", "archive", {
                                dismiss()
                                actions.change(p, mapOf("state" to "retired"), "Archived ${pageTitle(p)}")
                            }, danger = true)
                        }
                    )
                }
            }
        }
    }
}

// The page menu: Ask, Rename, Review, Copy as Markdown and Archive, each only when it applies.
@Composable
private fun PageMenu(
    page: Row,
    groups: List<ClaimGroup>,
    memory: Boolean,
    pending: Boolean,
    actions: TaskActions,
    onAsk: (() -> Unit)?,
    onRename: () -> Unit,
    onReview: () -> Unit,
    onBack: () -> Unit
) {
    val copyText = rememberCopyText()
    MoreButton { dismiss ->
        val pick = { act: () -> Unit ->
            {
                dismiss()
                act()
            }
        }
        if (!memory && onAsk != null) MenuItem("Ask", "sparkle", pick(onAsk))
        if (!memory) MenuItem("Rename", "edit", pick(onRename))
        if (pending) MenuItem("Review", "checklist", pick(onReview))
        if (hasLiveClaims(groups)) {
            MenuItem(
                "Copy as Markdown",
                "copy",
                pick {
                    copyText(wikiMarkdown(page.title, groups), "Page")
                }
            )
        }
        if (!memory) {
            MenuSeparator()
            MenuItem(
                "Archive",
                "archive",
                pick {
                    actions.change(page, mapOf("state" to "retired"), "Archived ${pageTitle(page)}")
                    onBack()
                },
                danger = true
            )
        }
    }
}

// The top of a wiki page: title and menu, claim count, summary (tap for all of it), Propose or Remember, and the
// pending banner.
@Composable
internal fun WikiPageHead(
    page: Row,
    groups: List<ClaimGroup>,
    stat: PageStats?,
    now: Long,
    memory: Boolean,
    readOnly: Boolean,
    profile: String?,
    actions: TaskActions,
    proposed: List<Row>,
    decided: String?,
    onAsk: (() -> Unit)?,
    onRename: () -> Unit,
    onReview: () -> Unit,
    onBack: () -> Unit,
    onRemember: ((String) -> Unit)?,
    onRejectAll: () -> Unit,
    onApproveAll: () -> Unit
) {
    var summaryOpen by rememberSaveable(page.key) { mutableStateOf(false) }
    Column(
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp8, bottom = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        LayoutRow(verticalAlignment = Alignment.CenterVertically) {
            Text(pageTitle(page), Modifier.weight(1f), style = SerifTitle)
            // The claim cards below sit inside the page margin, so the More glyph takes a card row's end inset
            // to line up with the rows' More buttons.
            Box(Modifier.padding(end = Tokens.listPad)) {
                CompositionLocalProvider(LocalRowEnd provides true) {
                    PageMenu(page, groups, memory, proposed.isNotEmpty(), actions, onAsk, onRename, onReview, onBack)
                }
            }
        }
        Text(pageMeta(stat, page, now), style = Type.subheadline, color = av.fgMuted, maxLines = 1)
        page.str("summary")?.takeIf { it.isNotEmpty() }?.let {
            Text(
                it,
                Modifier.heightIn(min = Tokens.touchSm).clickable {
                    summaryOpen = !summaryOpen
                },
                style = Type.body,
                color = av.fg,
                maxLines = if (summaryOpen) Int.MAX_VALUE else SUMMARY_LINES,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (!memory && !readOnly) {
            ProposeClaim(page, profile, actions)
        } else if (onRemember != null) RememberClaim(onRemember)
        PendingBanner(page, proposed, decided, readOnly, onRejectAll, onApproveAll)
    }
}

// Older claims under a toggle header with a note that the agent skips them.
internal fun LazyListScope.olderSection(
    older: List<Row>,
    staleIds: Set<String>,
    open: Boolean,
    onToggle: () -> Unit,
    row: @Composable (Row) -> Unit
) {
    if (older.isEmpty()) return
    item {
        Column {
            SectionHeader(olderHeading(staleIds.size), older.size.toString(), open = open, onToggle = onToggle)
            if (open) {
                Text(
                    "Retired or over 90 days old. The agent does not use these.",
                    Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
                    style = Type.footnote,
                    color = av.fgMuted
                )
            }
        }
    }
    if (open) lazyGroup(older, key = { "old:${it.key}" }) { row(it) }
}
