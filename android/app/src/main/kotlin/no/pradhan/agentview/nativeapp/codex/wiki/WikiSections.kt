package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import io.github.anshuman13.tilework.MenuEntries
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberCopyText
import io.github.anshuman13.tilework.stateLine
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead

private const val SUMMARY_LINES = 3

// Claims untouched for 90 days: a swipe right confirms one, left retires it.
internal fun LazyListScope.staleClaims(
    stale: List<Row>,
    titles: Map<String, String>,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    onClaim: (Row) -> Unit
) = items(stale, key = { "stale:${it.key}" }) { f ->
    val confirm = SwipeAction("Confirm", "check") { actions.confirmClaim(f) }.takeUnless { readOnly }
    val retire = SwipeAction("Retire", "archive") { actions.retireClaim(f) }.takeUnless { readOnly }
    ItemRow(
        f.str("text").orEmpty(),
        { onClaim(f) },
        RowLead.None,
        line = staleMeta(f, if (f.str("page_id").isNullOrEmpty()) "Memory" else titles[f.str("page_id")], now),
        start = confirm,
        end = retire,
        menu = if (confirm == null || retire == null) {
            null
        } else {
            { close ->
                val keep = MenuEntry(confirm.label, confirm.icon.orEmpty(), onClick = confirm.onSwipe)
                MenuEntries(
                    listOf(
                        keep,
                        MenuEntry(retire.label, retire.icon.orEmpty(), danger = true, onClick = retire.onSwipe)
                    ),
                    close
                )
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
) = items(changed, key = { "changed:${it.fact.key}" }) { r ->
    val line = driftMeta(r, titles[r.fact.str("page_id")], now)
    ItemRow(r.fact.str("text").orEmpty(), { onClaim(r.fact) }, RowLead.None, line = line)
}

// The newest current claims with their page, source or contester and age.
internal fun LazyListScope.recentClaims(
    recent: List<FeedEntry>,
    pages: List<Row>,
    now: Long,
    onClaim: (Row) -> Unit
) {
    val titles = pages.associate { it.key to pageTitle(it) }
    items(recent, key = { "recent:${it.fact.key}" }) { e ->
        val meta = feedMeta(e, titles, now)
        val contested = e.kind == FeedKind.Contested
        ItemRow(
            e.fact.str("text").orEmpty(),
            { onClaim(e.fact) },
            RowLead.None,
            line = if (contested) stateLine("Contested", palette.warn, meta) else meta
        )
    }
}

// What a page's More menu does.
internal class PageActs(val ask: (() -> Unit)?, val rename: () -> Unit, val review: () -> Unit, val archive: () -> Unit)

@Composable
internal fun PageMenu(page: Row, groups: List<ClaimGroup>, pending: Boolean, act: PageActs) {
    val copyText = rememberCopyText()
    MoreButton { close ->
        val entries = listOfNotNull(
            act.ask?.let { MenuEntry("Ask", "sparkle", onClick = it) },
            MenuEntry("Rename", "edit", onClick = act.rename),
            MenuEntry("Review", "checklist", onClick = act.review).takeIf { pending },
            MenuEntry("Copy as Markdown", "copy") { copyText(wikiMarkdown(page.title, groups), "Page") }
                .takeIf { hasLiveClaims(groups) },
            MenuEntry("Archive", "archive", danger = true, onClick = act.archive)
        )
        MenuEntries(entries, close)
    }
}

// What is under the page's name: its state, its summary, and the way to add to it.
@Composable
internal fun WikiPageHead(page: Row, stat: PageStats?, now: Long, propose: (@Composable () -> Unit)?) {
    var summaryOpen by rememberSaveable(page.key) { mutableStateOf(false) }
    Column(
        Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text(pageMeta(stat, page, now), style = Type.subheadline, color = palette.fgMuted)
        page.str("summary")?.takeIf { it.isNotEmpty() }?.let {
            Text(
                it,
                Modifier.heightIn(min = Tokens.touchSm).clickable { summaryOpen = !summaryOpen },
                style = Type.body,
                color = palette.fg,
                maxLines = if (summaryOpen) Int.MAX_VALUE else SUMMARY_LINES,
                overflow = TextOverflow.Ellipsis
            )
        }
        propose?.invoke()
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
            SectionHeader(olderHeading(toConfirm), open = open, onToggle = onToggle)
            if (open) {
                Text(
                    "Retired or over 90 days old. The agent does not use these.",
                    Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
                    style = Type.footnote,
                    color = palette.fgMuted
                )
            }
        }
    }
    if (open) items(older, key = { "old:${it.key}" }) { row(it) }
}
