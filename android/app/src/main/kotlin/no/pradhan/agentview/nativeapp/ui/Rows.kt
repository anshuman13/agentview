package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// The one row, group and ring of the phone's pages. A page draws none of its own.

const val GROUP_ROWS = 3
private const val LARGE_TEXT = 1.3f

// The size of a time's text at the normal text size, in dp.
private val TIME_TEXT = Type.meta.fontSize.value.dp

// What the ring at the start of a row says. Its colour is the state; a plain task is muted.
enum class RingState(val label: String?) { Task(null), NeedsYou("Needs you"), Working("Working"), Ready("Ready") }

@Composable
fun RingState.color(): Color = when (this) {
    RingState.Task -> av.fgMuted
    RingState.NeedsYou -> av.needsYou
    RingState.Working -> av.agent
    RingState.Ready -> av.ok
}

@Composable
fun StateRing(state: RingState, modifier: Modifier = Modifier) {
    val named = state.label?.let { l -> Modifier.semantics { contentDescription = l } } ?: Modifier
    if (state == RingState.Working) {
        WorkArc(modifier.then(named).size(Tokens.icon))
    } else {
        Box(modifier.then(named).size(Tokens.icon).border(Tokens.stroke, state.color(), CircleShape))
    }
}

// What stands before a row's title: a ring, a time, or nothing with the title still in line with the ringed rows.
sealed interface RowLead {
    data class Ring(val state: RingState) : RowLead

    data class Time(val text: String) : RowLead

    data object Blank : RowLead
}

// One swipe of a row; TalkBack has it as an action with the same name.
class RowSwipe(val label: String, val icon: String, val run: () -> Unit)

fun doneSwipe(run: () -> Unit) = RowSwipe("Done", "check", run)

fun laterSwipe(run: () -> Unit) = RowSwipe("Later", "calendar", run)

// The muted line of a row that starts with a state in its colour: "Needs you · agentview", "6 days late".
fun stateLine(state: String, color: Color, rest: String? = null): AnnotatedString = buildAnnotatedString {
    withStyle(SpanStyle(color = color)) { append(state) }
    if (!rest.isNullOrEmpty()) append(" · $rest")
}

// The row of tasks, asks, chats, routines and meetings: its lead, a title on one line, one muted line and at most one
// short time. A tap opens it, a tap on the ring runs onRing (complete), a swipe right is start and left is end, and a
// long press opens the menu. The title takes two lines at large text sizes.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRow(
    title: String,
    onClick: () -> Unit,
    lead: RowLead,
    modifier: Modifier = Modifier,
    line: CharSequence? = null,
    time: String? = null,
    onRing: (() -> Unit)? = null,
    start: RowSwipe? = null,
    end: RowSwipe? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
) {
    val swipes = listOfNotNull(start, end)
    val actions = swipes.map { s ->
        CustomAccessibilityAction(s.label) {
            s.run()
            true
        }
    }
    val body = @Composable {
        MenuBox(menu, Modifier.background(rowFill())) { hold ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne)
                    .combinedClickable(onLongClickLabel = "More", onLongClick = hold, onClick = onClick)
                    .semantics { customActions = actions }.padding(end = Tokens.listPad)
            ) {
                Lead(lead, onRing, Modifier.alignByBaseline())
                RowText(title, line, Modifier.weight(1f).alignByBaseline())
                if (time != null) SideTime(time, Modifier.alignByBaseline().padding(start = Tokens.sp6))
            }
        }
    }
    Box(modifier) {
        if (swipes.isEmpty()) {
            body()
        } else {
            SwipeRow(
                start?.run,
                end?.run,
                { side -> SwipeBack(if (side == SwipeSide.Start) start else end, side) },
                body
            )
        }
    }
}

// The row with the menu its long press opens; hold is null when there is none.
@Composable
private fun MenuBox(
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)?,
    modifier: Modifier = Modifier,
    row: @Composable (hold: (() -> Unit)?) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        row(menu?.let { { open = true } })
        if (menu != null) {
            Box(Modifier.align(Alignment.BottomEnd).padding(end = Tokens.listPad)) {
                Menu(open, { open = false }) { menu { open = false } }
            }
        }
    }
}

@Composable
private fun SwipeBack(swipe: RowSwipe?, side: SwipeSide) {
    val s = swipe ?: return
    if (side == SwipeSide.Start) {
        SwipeLabel(av.okContainer, s.icon, s.label, av.onOkContainer, start = true)
    } else {
        SwipeLabel(av.sunken, s.icon, s.label, av.fg)
    }
}

@Composable
private fun RowText(title: String, line: CharSequence?, modifier: Modifier = Modifier) {
    val lines = if (LocalDensity.current.fontScale >= LARGE_TEXT) 2 else 1
    Column(modifier.padding(vertical = Tokens.sp4)) {
        Text(title, style = Type.body, color = av.fg, maxLines = lines, overflow = TextOverflow.Ellipsis)
        if (!line.isNullOrEmpty()) {
            Text(
                line as? AnnotatedString ?: AnnotatedString(line.toString()),
                style = Type.meta,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

// A time on the title's baseline, with digits of one width.
@Composable
private fun SideTime(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier,
    style = Type.meta.copy(fontFeatureSettings = "tnum"),
    color = av.fgMuted,
    softWrap = false
)

@Composable
private fun Lead(lead: RowLead, onRing: (() -> Unit)?, modifier: Modifier = Modifier) {
    when (lead) {
        RowLead.Blank -> Spacer(Modifier.width(Tokens.ringText))
        is RowLead.Time -> {
            // Grows with the text, so a time is never cut and the titles under each other stay in line.
            val wide = with(LocalDensity.current) { Tokens.timeW * (Type.meta.fontSize.toDp() / TIME_TEXT) }
            Box(modifier.padding(start = Tokens.listPad, end = Tokens.sp6).width(wide)) { SideTime(lead.text) }
        }
        is RowLead.Ring -> {
            // The ring sits on the middle of the title's first line; its touch target is the whole start of the row.
            val drop = with(LocalDensity.current) { (Type.body.lineHeight.toDp() - Tokens.icon) / 2 }
            val tap = onRing?.let { Modifier.clickable(onClickLabel = "Complete", onClick = it) } ?: Modifier
            Box(Modifier.width(Tokens.ringText).heightIn(min = Tokens.touch).then(tap)) {
                StateRing(
                    lead.state,
                    Modifier.padding(start = Tokens.listPad, top = Tokens.sp4 + drop.coerceAtLeast(0.dp))
                )
            }
        }
    }
}

// The muted heading over a group of rows.
@Composable
fun GroupHeading(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(top = Tokens.sp10, bottom = Tokens.sp2)
        .semantics { heading() },
    style = Type.subheadline,
    color = av.fgMuted
)

// A muted line that shows more of what is above it: "Show 5 more", "Go through all 8". start is where its text begins;
// wide = false is only as wide as its text.
@Composable
fun MoreRow(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    start: Dp = Tokens.ringText,
    wide: Boolean = true
) = Box(
    (if (wide) modifier.fillMaxWidth() else modifier).heightIn(min = Tokens.touch).clickable(onClick = onClick)
        .padding(start = start, end = if (wide) Tokens.listPad else 0.dp),
    contentAlignment = Alignment.CenterStart
) { Text(text, style = Type.subheadline, color = av.fgMuted) }

// How many of a group's rows show: all when it is open, else the first few.
fun shownRows(total: Int, open: Boolean, limit: Int = GROUP_ROWS): Int = if (open) total else minOf(total, limit)

// A heading and its first rows, then "Show N more". A group without rows is not shown.
fun <T> LazyListScope.itemGroup(
    title: String,
    rows: List<T>,
    key: (T) -> Any,
    open: Boolean,
    onOpen: () -> Unit,
    limit: Int = GROUP_ROWS,
    row: @Composable (T) -> Unit
) {
    if (rows.isEmpty()) return
    val shown = shownRows(rows.size, open, limit)
    item(key = "group-$title") { GroupHeading(title) }
    items(rows.take(shown), key = key) { row(it) }
    if (shown < rows.size) item(key = "more-$title") { MoreRow("Show ${rows.size - shown} more", onOpen) }
}
