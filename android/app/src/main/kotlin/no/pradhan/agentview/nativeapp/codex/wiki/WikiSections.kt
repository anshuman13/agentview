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
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalRowEnd
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import androidx.compose.foundation.layout.Row as LayoutRow

private const val SUMMARY_LINES = 3

// Claims untouched for 90 days, each with Confirm and Retire.
internal fun LazyListScope.staleClaims(
    stale: List<Row>,
    titles: Map<String, String>,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    onClaim: (Row) -> Unit
) = lazyGroup(stale, key = { "stale:${it.key}" }) { f ->
    ListRow(
        f.str("text") ?: "",
        staleMeta(f, if (f.str("page_id").isNullOrEmpty()) "Memory" else titles[f.str("page_id")], now),
        onClick = { onClaim(f) },
        trailing = if (readOnly) {
            null
        } else {
            { Button("Confirm", { actions.confirmClaim(f) }, size = ButtonSize.Sm) }
        },
        menu = if (readOnly) {
            null
        } else {
            { dismiss ->
                MenuItem("Retire", "archive", {
                    dismiss()
                    actions.retireClaim(f)
                }, danger = true)
            }
        }
    )
}

// Claims a later decision may have changed.
internal fun LazyListScope.changedClaims(
    changed: List<Drift>,
    titles: Map<String, String>,
    now: Long,
    onClaim: (Row) -> Unit
) = lazyGroup(changed, key = { "changed:${it.fact.key}" }) { r ->
    ListRow(
        r.fact.str("text") ?: "",
        driftMeta(r, titles[r.fact.str("page_id")], now),
        onClick = { onClaim(r.fact) }
    )
}

// The newest current claims with their page, source or contester and age.
internal fun LazyListScope.recentClaims(
    recent: List<FeedEntry>,
    pages: List<Row>,
    now: Long,
    onClaim: (Row) -> Unit
) {
    val titles = pages.associate { it.key to pageTitle(it) }
    lazyGroup(recent, key = { "recent:${it.fact.key}" }) { e ->
        ListRow(
            e.fact.str("text") ?: "",
            feedMeta(e, titles, now),
            onClick = { onClaim(e.fact) },
            state = if (e.kind == FeedKind.Contested) ({ Badge("Contested", BadgeTone.Waiting) }) else null
        )
    }
}

@Composable
private fun PageMenu(
    page: Row,
    groups: List<ClaimGroup>,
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
        if (onAsk != null) MenuItem("Ask", "sparkle", pick(onAsk))
        MenuItem("Rename", "edit", pick(onRename))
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

@Composable
internal fun WikiPageHead(
    page: Row,
    groups: List<ClaimGroup>,
    stat: PageStats?,
    now: Long,
    readOnly: Boolean,
    profile: String?,
    actions: TaskActions,
    proposed: List<Row>,
    decided: String?,
    onAsk: (() -> Unit)?,
    onRename: () -> Unit,
    onReview: () -> Unit,
    onBack: () -> Unit,
    onRejectAll: () -> Unit,
    onApproveAll: () -> Unit
) {
    var summaryOpen by rememberSaveable(page.key) { mutableStateOf(false) }
    Column(
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp8, bottom = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        LayoutRow(verticalAlignment = Alignment.CenterVertically) {
            Text(pageTitle(page), Modifier.weight(1f), style = Type.title)
            // The claim cards below sit inside the page margin, so the More glyph takes a card row's end inset
            // to line up with the rows' More buttons.
            Box(Modifier.padding(end = Tokens.listPad)) {
                CompositionLocalProvider(LocalRowEnd provides true) {
                    PageMenu(page, groups, proposed.isNotEmpty(), actions, onAsk, onRename, onReview, onBack)
                }
            }
        }
        Text(pageMeta(stat, page, now), style = Type.subheadline, color = av.fgMuted)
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
        if (!readOnly) ProposeClaim(page, profile, actions)
        PendingBanner(page, proposed, decided, readOnly, onRejectAll, onApproveAll)
    }
}

internal fun LazyListScope.olderSection(
    older: List<Row>,
    toConfirm: Int,
    open: Boolean,
    onToggle: () -> Unit,
    row: @Composable (Row) -> Unit
) {
    if (older.isEmpty()) return
    item {
        Column {
            SectionHeader(olderHeading(toConfirm), older.size.toString(), open = open, onToggle = onToggle)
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
