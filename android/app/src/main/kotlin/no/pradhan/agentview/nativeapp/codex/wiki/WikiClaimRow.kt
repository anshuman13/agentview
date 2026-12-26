package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuEntries
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.SwipeLabel
import io.github.anshuman13.tilework.SwipeRow
import io.github.anshuman13.tilework.SwipeSide
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.plural
import io.github.anshuman13.tilework.rememberCopyText
import io.github.anshuman13.tilework.rowFill
import io.github.anshuman13.tilework.stateLine
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.shownTitle

// Where a claim's links lead.
internal class ClaimLinks(
    val chat: (String) -> Unit,
    val task: (Row) -> Unit = {},
    val meeting: (Row) -> Unit = {}
)

// What the page says about one claim: stale asks if it is still true, flash marks the one that was looked for, and
// mentions are the tasks and meetings with its words.
internal class ClaimNotes(val stale: Boolean, val flash: Boolean, val mentions: List<Row> = emptyList())

@Composable
private fun claimMeta(f: Row, stale: Boolean): AnnotatedString {
    val contest = contestOf(f)
    val source = sourcesOf(f).firstOrNull()?.label
    return when {
        contest != null -> stateLine("Contested by ${contest.by}", palette.warn, source.orEmpty())
        f.str("state") == "proposed" -> stateLine("Proposed", palette.warn, source.orEmpty())
        stale -> stateLine("Still true?", palette.warn, source.orEmpty())
        else -> AnnotatedString(source.orEmpty())
    }
}

// A claim on its page. A tap shows all of it and its dates. A proposed one is approved with a swipe right and rejected
// with a swipe left, an old one confirmed or retired; a long press has the rest.
@Composable
internal fun ClaimRow(
    c: Claim,
    now: Long,
    actions: TaskActions,
    review: ReviewOps,
    page: String,
    links: ClaimLinks,
    notes: ClaimNotes
) {
    val f = c.fact
    val copyText = rememberCopyText()
    val uri = LocalUriHandler.current
    var expanded by remember(f.key) { mutableStateOf(false) }
    var editing by remember(f.key) { mutableStateOf(false) }
    val acts = claimActions(f, notes.stale)
    val edit = MenuEntry("Edit", "edit") { editing = true }
    val cite = MenuEntry("Cite", "link") { copyText(citeText(page, f, now), "Claim") }
    val swipes = claimSwipes(f, acts, actions, review)
    val entries = listOfNotNull(edit.takeIf { "edit" in acts.menu }, cite.takeIf { "cite" in acts.menu }) +
        claimEntries(f, acts, actions, links) + sourceEntries(f, uri::openUri) +
        notes.mentions.map { mention(it, links) }
    Column {
        ClaimSwipe(swipes.first, swipes.second, entries) { hold ->
            ListRow(
                f.str("text").orEmpty(),
                claimMeta(f, notes.stale),
                clamp = if (expanded) Int.MAX_VALUE else CLAIM_LINES,
                selected = notes.flash,
                onClick = { expanded = !expanded },
                onLongClick = hold
            )
        }
        contestOf(f)?.note?.ifEmpty { null }?.let { ClaimNote(it) }
        if (expanded) claimDates(c, now)?.let { ClaimNote(it) }
    }
    if (editing) {
        ClaimTextSheet("Edit claim", f.str("text").orEmpty(), "Save", { editing = false }, claim = true) { text ->
            review.edit(f, text)
        }
    }
}

private const val CLAIM_LINES = 3

@Composable
private fun ClaimNote(text: String) = Text(
    text,
    Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp4),
    style = Type.footnote,
    color = palette.fgMuted
)

// "Updated 3 Jan, replaced 2 Dec"; null without a date.
private fun claimDates(c: Claim, now: Long): String? {
    val old = c.old.mapNotNull { it.long("at") }.map { "replaced ${shortDate(it, now)}" }
    return (listOfNotNull(c.fact.long("at")?.let { "updated ${shortDate(it, now)}" }) + old)
        .joinToString(", ").replaceFirstChar { it.uppercase() }.ifEmpty { null }
}

// The swipes right and left of a claim, by what its state asks for.
private fun claimSwipes(
    f: Row,
    acts: ClaimActions,
    actions: TaskActions,
    review: ReviewOps
): Pair<SwipeAction?, SwipeAction?> = when {
    "approve" in acts.buttons -> approveSwipe(f, review) to rejectSwipe(f, review)
    "confirm" in acts.buttons ->
        SwipeAction("Confirm", "check") { actions.confirmClaim(f) } to
            SwipeAction("Retire", "archive") { actions.retireClaim(f) }
    else -> null to null
}

private fun claimEntries(f: Row, acts: ClaimActions, actions: TaskActions, links: ClaimLinks): List<MenuEntry> {
    val resolve = MenuEntry("Resolve", "check") {
        actions.change(f, mapOf("contested" to null), "Marked as resolved")
    }
    val restore = MenuEntry("Restore", "history") { actions.change(f, mapOf("state" to null), "Claim restored") }
    val retire = MenuEntry("Retire", "archive", danger = true) { actions.retireClaim(f) }
    return listOfNotNull(
        resolve.takeIf { "resolve" in acts.menu },
        restore.takeIf { "restore" in acts.menu },
        chatOf(f)?.let { id -> MenuEntry("Open chat", "comment") { links.chat(id) } },
        retire.takeIf { "retire" in acts.menu }
    )
}

// The links the claim's line does not show.
private fun sourceEntries(f: Row, open: (String) -> Unit) = sourcesOf(f).drop(1).mapNotNull { s ->
    safeHref(s.url)?.let { href -> MenuEntry("${s.kindLabel}: ${s.label}", s.icon) { open(href) } }
}

private fun mention(r: Row, links: ClaimLinks) = if (r.table == "meetings") {
    val day = r.long("starts_at")?.let { " ${dayLabel(it)}" }.orEmpty()
    MenuEntry(meetingTitle(r) + day, "calendar") { links.meeting(r) }
} else {
    MenuEntry(shownTitle(r), "checklist") { links.task(r) }
}

internal fun approveSwipe(f: Row, review: ReviewOps) = SwipeAction("Approve", "check") { review.approve(listOf(f)) }

internal fun rejectSwipe(f: Row, review: ReviewOps) = SwipeAction("Reject", "close") { review.reject(listOf(f)) }

// A row of more than one line with its swipes and the menu of its long press; TalkBack has the swipes as actions.
@Composable
internal fun ClaimSwipe(
    start: SwipeAction?,
    end: SwipeAction?,
    entries: List<MenuEntry>,
    row: @Composable (hold: (() -> Unit)?) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    val spoken = listOfNotNull(start, end).map { s ->
        CustomAccessibilityAction(s.label) {
            s.onSwipe()
            true
        }
    }
    val body = @Composable {
        Box(Modifier.background(rowFill()).semantics { customActions = spoken }) {
            row(if (entries.isEmpty()) null else ({ open = true }))
            Box(Modifier.align(Alignment.BottomEnd).padding(end = Tokens.listPad)) {
                Menu(open, { open = false }) { MenuEntries(entries, { open = false }) }
            }
        }
    }
    if (start == null && end == null) return body()
    SwipeRow(start, end, background = { side ->
        when (side) {
            SwipeSide.Start -> start?.let {
                SwipeLabel(
                    palette.okContainer,
                    icon = it.icon,
                    text = it.label,
                    tint = palette.onOkContainer,
                    start = true
                )
            }
            SwipeSide.End -> end?.let { SwipeLabel(palette.sunken, icon = it.icon, text = it.label, tint = palette.fg) }
        }
    }) { body() }
}

// The page's proposed claims with Reject all and Approve all, then what was decided until the page is left.
@Composable
internal fun PendingBanner(
    page: Row,
    proposed: List<Row>,
    decided: String?,
    readOnly: Boolean,
    onReject: () -> Unit,
    onApprove: () -> Unit
) {
    if (proposed.isEmpty()) {
        if (decided != null) {
            Text(decided, Modifier.padding(Tokens.listPad), style = Type.subheadline, color = palette.fgMuted)
        }
        return
    }
    Text(
        (if (page.str("state") == "proposed") "New page with " else "") + plural(proposed.size, "proposed claim"),
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.subheadline,
        color = palette.fg
    )
    if (readOnly) return
    ButtonRow {
        Button("Reject all", onReject, Modifier.weight(1f))
        Button("Approve all", onApprove, Modifier.weight(1f), variant = ButtonVariant.Filled)
    }
}
