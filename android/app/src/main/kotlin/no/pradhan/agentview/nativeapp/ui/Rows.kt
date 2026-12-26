package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.Dp
import io.github.anshuman13.tilework.Hairline
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.MarkButton
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.ROW_TITLE_LINES
import io.github.anshuman13.tilework.RowTime
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.SwipeRow
import io.github.anshuman13.tilework.TickMark
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rowFill

const val GROUP_ROWS = 3
private const val COMPLETE = "Complete"

// Where the title of a row with a lead starts, for a text of one's own under it.
val RowText: Dp = Tokens.listPad + Tokens.leadWidth + Tokens.sp8

// What stands before a row's title: a ring, a time, or nothing with the title still in line with the ringed rows.
sealed interface RowLead {
    data class Ring(val state: RingState) : RowLead

    // What a chat does.
    data class Sign(val sign: ChatSign, val label: String = sign.label) : RowLead

    data class Time(val text: String) : RowLead

    // What kind of thing the row opens, such as a source under an answer. A fault is red.
    data class Icon(val name: String, val fault: Boolean = false) : RowLead

    // The square of a row you pick; the row takes the tap.
    data class Tick(val on: Boolean) : RowLead

    data object Blank : RowLead

    // The title starts at the page's edge, on a page without rings or times.
    data object None : RowLead
}

fun doneSwipe(run: () -> Unit) = SwipeAction("Done", "check", run)

fun laterSwipe(run: () -> Unit) = SwipeAction("Later", "calendar", run)

// Tilework's ListRow for tasks, asks, chats, routines and meetings: its lead, a title on at most two lines, one muted
// line and at most one short time. A tap opens it, a tap on the ring runs onRing (named by ringLabel), a swipe right is
// start and left is end, and a long press opens the menu. trailing is a chevron or one text button in place of the
// time. lined is the row of a long list, with a line under it.
@Composable
fun ItemRow(
    title: CharSequence,
    onClick: () -> Unit,
    lead: RowLead,
    modifier: Modifier = Modifier,
    line: CharSequence? = null,
    wraps: Boolean = false,
    time: CharSequence? = null,
    onRing: (() -> Unit)? = null,
    ringLabel: String = COMPLETE,
    selected: Boolean = false,
    lined: Boolean = false,
    start: SwipeAction? = null,
    end: SwipeAction? = null,
    trailing: (@Composable () -> Unit)? = null,
    // A long press opens the menu, or what this shows in its place.
    onHold: (() -> Unit)? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
) = Swiped(start, end, modifier) {
    ListRow(
        title,
        line,
        leading = if (lead == RowLead.None) null else ({ Lead(lead, onRing, ringLabel) }),
        trailing = rowEnd(time, trailing),
        menu = menu,
        menuButton = false,
        clamp = ROW_TITLE_LINES,
        metaClamp = if (wraps) Int.MAX_VALUE else 1,
        selected = selected,
        onClick = onClick,
        onLongClick = onHold
    )
    if (lined) Hairline(Modifier.align(Alignment.BottomCenter).padding(horizontal = Tokens.listPad))
}

private fun rowEnd(time: CharSequence?, trailing: (@Composable () -> Unit)?): (@Composable RowScope.() -> Unit)? {
    if (time == null && trailing == null) return null
    return {
        if (time != null) RowTime(time.toString())
        trailing?.invoke()
    }
}

@Composable
private fun Swiped(
    start: SwipeAction?,
    end: SwipeAction?,
    modifier: Modifier = Modifier,
    row: @Composable BoxScope.() -> Unit
) = if (start == null && end == null) {
    Box(modifier, content = row)
} else {
    SwipeRow(start, end, modifier) { Box(Modifier.background(rowFill()), content = row) }
}

@Composable
private fun Lead(lead: RowLead, onRing: (() -> Unit)?, ringLabel: String) {
    val mark = @Composable {
        when (lead) {
            RowLead.Blank, RowLead.None -> Spacer(Modifier)
            is RowLead.Time -> RowTime(lead.text)
            is RowLead.Icon ->
                TileworkIcon(lead.name, null, Tokens.icon, tint = if (lead.fault) palette.err else palette.fgMuted)
            is RowLead.Tick -> TickMark(lead.on)
            is RowLead.Ring -> StateRing(lead.state)
            is RowLead.Sign -> SignIcon(lead.sign, label = lead.label)
        }
    }
    if (onRing == null) mark() else MarkButton(ringLabel, onRing) { mark() }
}

// A step of a list to tick. A done one stays, muted.
@Composable
fun TickRow(text: String, done: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) =
    ListRow(
        text,
        leading = { TickMark(done) },
        muted = done,
        modifier = modifier.semantics {
            role = Role.Checkbox
            toggleableState = ToggleableState(done)
        },
        onClick = onToggle
    )

// What a long press on a heading offers for its whole group.
fun swipeMenu(actions: List<SwipeAction>): (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? {
    if (actions.isEmpty()) return null
    return { close ->
        actions.forEach { a ->
            MenuItem(a.label, a.icon.orEmpty(), {
                close()
                a.onSwipe()
            })
        }
    }
}

// How many of a group's rows show: all when it is open, else the first few.
fun shownRows(total: Int, open: Boolean, limit: Int = GROUP_ROWS): Int = if (open) total else minOf(total, limit)

// A heading and its first rows, then "Show N more", or what more says, whose text begins at start. A group without rows
// is not shown.
fun <T> LazyListScope.itemGroup(
    title: String,
    rows: List<T>,
    key: (T) -> Any,
    open: Boolean,
    onOpen: () -> Unit,
    limit: Int = GROUP_ROWS,
    hold: List<SwipeAction> = emptyList(),
    more: (Int) -> String = { "Show $it more" },
    start: Dp = RowText,
    row: @Composable (T) -> Unit
) {
    if (rows.isEmpty()) return
    val shown = shownRows(rows.size, open, limit)
    // With a limit of 0 the closed group is only its line of more.
    if (shown > 0) item(key = "group-$title") { SectionHeader(title, menu = swipeMenu(hold)) }
    items(rows.take(shown), key = key) { row(it) }
    if (shown < rows.size) item(key = "more-$title") { MoreRow(more(rows.size - shown), onOpen, start = start) }
}
