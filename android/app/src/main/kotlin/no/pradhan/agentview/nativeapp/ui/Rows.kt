package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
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
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// The one row, group and ring of the phone's pages. A page draws none of its own.

const val GROUP_ROWS = 3
private const val TITLE_LINES = 2
private const val COMPLETE = "Complete"
private val RowTitle = Type.body.copy(fontWeight = FontWeight.Medium)
private val GroupTitle = Type.callout.copy(fontWeight = FontWeight.SemiBold)

// The size of a time's text at the normal text size, in dp.
private val TIME_TEXT = Type.meta.fontSize.value.dp

// What the ring at the start of a row says. Its colour is the state; a plain task is muted.
enum class RingState(val label: String?) {
    Task(null),
    NeedsYou("Needs you"),
    Working("Working"),
    Ready("Ready"),
    Done("Done"),
    Failed("Failed")
}

@Composable
fun RingState.color(): Color = when (this) {
    RingState.Task -> av.fgMuted
    RingState.NeedsYou -> av.needsYou
    RingState.Working -> av.agent
    RingState.Ready, RingState.Done -> av.ok
    RingState.Failed -> av.err
}

@Composable
fun StateRing(state: RingState, modifier: Modifier = Modifier) {
    val named = state.label?.let { l -> Modifier.semantics { contentDescription = l } } ?: Modifier
    if (state == RingState.Working) {
        WorkArc(modifier.then(named).size(Tokens.icon))
    } else {
        Box(
            modifier.then(named).size(Tokens.icon).border(Tokens.stroke, state.color(), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            val mark = if (state == RingState.Done) "check" else "close".takeIf { state == RingState.Failed }
            mark?.let { AvIcon(it, null, Tokens.iconSm, tint = state.color()) }
        }
    }
}

// What stands before a row's title: a ring, a time, or nothing with the title still in line with the ringed rows.
sealed interface RowLead {
    data class Ring(val state: RingState) : RowLead

    // What a chat does.
    data class Sign(val sign: ChatSign, val label: String = sign.label) : RowLead

    data class Time(val text: String) : RowLead

    // What kind of thing the row opens, such as a source under an answer.
    data class Icon(val name: String) : RowLead

    // The square of a row you pick; the row takes the tap.
    data class Tick(val on: Boolean) : RowLead

    data object Blank : RowLead

    // The title starts at the page's edge, on a page without rings or times.
    data object None : RowLead
}

// One swipe of a row, or one thing a long press on a heading offers; TalkBack has it as an action with the same name.
class RowSwipe(val label: String, val icon: String, val run: () -> Unit)

fun doneSwipe(run: () -> Unit) = RowSwipe("Done", "check", run)

fun laterSwipe(run: () -> Unit) = RowSwipe("Later", "calendar", run)

// The muted line of a row that starts with a state in its colour: "Needs you · agentview", "6 days late".
fun stateLine(state: String, color: Color, rest: String? = null): AnnotatedString = buildAnnotatedString {
    withStyle(SpanStyle(color = color)) { append(state) }
    if (!rest.isNullOrEmpty()) append(" · $rest")
}

// The row of tasks, asks, chats, routines and meetings: its lead, a title on at most two lines, one muted line and at
// most one short time, or the lines a file gained and lost. A tap opens it, a tap on the ring runs onRing (named by
// ringLabel), a swipe right is start and left is end, and a long press opens the menu. trailing is a chevron or one
// text button in place of the time. With middle all of it stands in the middle of the row, as in a list of chats.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRow(
    title: CharSequence,
    onClick: () -> Unit,
    lead: RowLead,
    modifier: Modifier = Modifier,
    line: CharSequence? = null,
    time: CharSequence? = null,
    onRing: (() -> Unit)? = null,
    ringLabel: String = COMPLETE,
    selected: Boolean = false,
    middle: Boolean = false,
    start: RowSwipe? = null,
    end: RowSwipe? = null,
    trailing: (@Composable () -> Unit)? = null,
    // A long press opens the menu, or what this shows in its place.
    onHold: (() -> Unit)? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
) {
    val actions = swipeActions(listOfNotNull(start, end))
    val body = @Composable {
        MenuBox(menu, Modifier.background(if (selected) av.selected else rowFill())) { hold ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne)
                    .combinedClickable(onLongClickLabel = "More", onLongClick = hold ?: onHold, onClick = onClick)
                    .semantics { customActions = actions }.padding(end = Tokens.listPad)
            ) {
                val place = place(middle)
                Lead(lead, onRing, ringLabel, place(middle || lead is RowLead.Icon || lead is RowLead.Tick), middle)
                RowText(title, line, Modifier.weight(1f).then(place))
                if (time != null) SideTime(time, place.padding(start = Tokens.sp6))
                if (trailing != null) Box(Modifier.align(Alignment.CenterVertically)) { trailing() }
            }
        }
    }
    Box(modifier) { Swiped(start, end, body) }
}

private fun RowScope.place(middle: Boolean) =
    if (middle) Modifier.align(Alignment.CenterVertically) else Modifier.alignByBaseline()

@Composable
private fun Swiped(start: RowSwipe?, end: RowSwipe?, row: @Composable () -> Unit) {
    if (start == null && end == null) {
        row()
    } else {
        SwipeRow(start?.run, end?.run, { side -> SwipeBack(if (side == SwipeSide.Start) start else end, side) }, row)
    }
}

private fun swipeActions(swipes: List<RowSwipe>) = swipes.map { s ->
    CustomAccessibilityAction(s.label) {
        s.run()
        true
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
private fun RowText(words: CharSequence, line: CharSequence?, modifier: Modifier = Modifier) {
    val title = words as? AnnotatedString ?: AnnotatedString(words.toString())
    Column(modifier.padding(vertical = Tokens.sp4)) {
        Text(title, style = RowTitle, color = av.fg, maxLines = TITLE_LINES, overflow = TextOverflow.Ellipsis)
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
private fun SideTime(text: CharSequence, modifier: Modifier = Modifier) = Text(
    text as? AnnotatedString ?: AnnotatedString(text.toString()),
    modifier,
    style = Type.meta.copy(fontFeatureSettings = "tnum"),
    color = av.fgMuted,
    softWrap = false
)

@Composable
private fun Lead(
    lead: RowLead,
    onRing: (() -> Unit)?,
    ringLabel: String,
    modifier: Modifier = Modifier,
    middle: Boolean = false
) {
    when (lead) {
        RowLead.Blank -> Spacer(Modifier.width(Tokens.ringText))
        RowLead.None -> Spacer(Modifier.width(Tokens.listPad))
        is RowLead.Time -> {
            // Grows with the text, so a time is never cut and the titles under each other stay in line.
            val wide = with(LocalDensity.current) { Tokens.timeW * (Type.meta.fontSize.toDp() / TIME_TEXT) }
            Box(modifier.padding(start = Tokens.listPad, end = Tokens.sp6).width(wide)) { SideTime(lead.text) }
        }
        is RowLead.Icon -> Box(modifier.padding(start = Tokens.listPad, end = Tokens.sp8)) {
            AvIcon(lead.name, null, Tokens.iconMd, tint = av.fgMuted)
        }
        is RowLead.Sign -> if (middle) {
            Box(modifier.width(Tokens.ringText).padding(start = Tokens.listPad)) {
                SignIcon(lead.sign, label = lead.label)
            }
        } else {
            SignLead(lead)
        }
        is RowLead.Tick -> Box(modifier.width(Tokens.ringText).padding(start = Tokens.listPad)) {
            TickMark(lead.on)
        }
        is RowLead.Ring -> RingTap(lead.state, onTap = onRing, label = ringLabel)
    }
}

// The sign on the middle of the title's first line, where a ring would be.
@Composable
private fun SignLead(lead: RowLead.Sign) {
    val drop = with(LocalDensity.current) { (Type.body.lineHeight.toDp() - Tokens.icon) / 2 }
    Box(Modifier.width(Tokens.ringText)) {
        val place = Modifier.padding(start = Tokens.listPad, top = Tokens.sp4 + drop.coerceAtLeast(0.dp))
        SignIcon(lead.sign, place, lead.label)
    }
}

// The ring at the start of a row or of an item's page, on the middle of the first line of text in style that starts
// top under the edge. Its touch target is the whole start.
@Composable
fun RingTap(
    state: RingState,
    modifier: Modifier = Modifier,
    onTap: (() -> Unit)? = null,
    label: String = COMPLETE,
    style: TextStyle = Type.body,
    top: Dp = Tokens.sp4
) {
    val drop = with(LocalDensity.current) { (style.lineHeight.toDp() - Tokens.icon) / 2 }
    val tap = onTap?.let { Modifier.clickable(onClickLabel = label, onClick = it) } ?: Modifier
    Box(modifier.width(Tokens.ringText).heightIn(min = Tokens.touch).then(tap)) {
        StateRing(state, Modifier.padding(start = Tokens.listPad, top = top + drop.coerceAtLeast(0.dp)))
    }
}

// A step to tick: a ring and its whole text, struck through once done. The whole row ticks it.
@Composable
fun TickRow(text: String, done: Boolean, onTick: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().toggleable(done, role = Role.Checkbox, onValueChange = { onTick() })
        .padding(end = Tokens.listPad)
) {
    RingTap(
        if (done) RingState.Done else RingState.Task,
        Modifier.clearAndSetSemantics {},
        top = Tokens.sp6
    )
    Text(
        text,
        Modifier.weight(1f).padding(vertical = Tokens.sp6),
        style = Type.body,
        color = if (done) av.fgMuted else av.fg,
        textDecoration = if (done) TextDecoration.LineThrough else null
    )
}

// One fact of an item's page: its name, and its value at the right. A tap opens its choices; leads marks the one that
// goes to another page.
@Composable
fun FactRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    leads: Boolean = false,
    onClick: (() -> Unit)? = null
) = Row(
    modifier.fillMaxWidth().heightIn(min = Tokens.touch)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(label, style = Type.body, color = av.fg)
    Text(value, Modifier.weight(1f), style = Type.body, color = av.fgMuted, textAlign = TextAlign.End)
    if (leads) AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
}

// The heading over a group of rows, muted in a list of chats. A long press offers what hold does to the whole group.
@Composable
fun GroupHeading(
    text: String,
    modifier: Modifier = Modifier,
    hold: List<RowSwipe> = emptyList(),
    muted: Boolean = false
) {
    if (hold.isEmpty()) return HeadingText(text, modifier, muted = muted)
    val haptic = LocalHapticFeedback.current
    MenuBox(holdMenu(hold), modifier) { open ->
        val press = Modifier.heightIn(min = Tokens.touch).pointerInput(Unit) {
            detectTapGestures(onLongPress = {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                open?.invoke()
            })
        }
        HeadingText(text, press, hold, muted)
    }
}

@Composable
private fun HeadingText(
    text: String,
    modifier: Modifier = Modifier,
    hold: List<RowSwipe> = emptyList(),
    muted: Boolean = false
) {
    val spoken = hold.map { a ->
        CustomAccessibilityAction(a.label) {
            a.run()
            true
        }
    }
    Text(
        text,
        modifier.fillMaxWidth().semantics {
            heading()
            if (spoken.isNotEmpty()) customActions = spoken
        }.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp10, bottom = Tokens.sp2),
        style = if (muted) Type.subheadline else GroupTitle,
        color = if (muted) av.fgMuted else av.fg
    )
}

private fun holdMenu(hold: List<RowSwipe>): (@Composable ColumnScope.(() -> Unit) -> Unit)? {
    if (hold.isEmpty()) return null
    return { close ->
        hold.forEach { a ->
            MenuItem(a.label, a.icon, {
                close()
                a.run()
            })
        }
    }
}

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

// A heading and its first rows, then "Show N more", or what more says, whose text begins at start. A group without rows
// is not shown.
fun <T> LazyListScope.itemGroup(
    title: String,
    rows: List<T>,
    key: (T) -> Any,
    open: Boolean,
    onOpen: () -> Unit,
    limit: Int = GROUP_ROWS,
    hold: List<RowSwipe> = emptyList(),
    more: (Int) -> String = { "Show $it more" },
    start: Dp = Tokens.ringText,
    row: @Composable (T) -> Unit
) {
    if (rows.isEmpty()) return
    val shown = shownRows(rows.size, open, limit)
    // With a limit of 0 the closed group is only its line of more.
    if (shown > 0) item(key = "group-$title") { GroupHeading(title, hold = hold) }
    items(rows.take(shown), key = key) { row(it) }
    if (shown < rows.size) item(key = "more-$title") { MoreRow(more(rows.size - shown), onOpen, start = start) }
}
