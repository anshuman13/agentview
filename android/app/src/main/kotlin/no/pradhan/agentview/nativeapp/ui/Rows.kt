package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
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
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// The one row, group and ring of the phone's pages. A page draws none of its own.

const val GROUP_ROWS = 3
private const val TITLE_LINES = 2
private const val TICK_CORNER = 25
private const val COMPLETE = "Complete"
private val RowTitle = Type.body.copy(fontWeight = FontWeight.Medium)
internal val PageTitle = Type.title.copy(fontSize = 24.sp, lineHeight = 32.sp, fontWeight = FontWeight.Medium)

// The memory a page or a card asks about, in a card beside another one, and in a chat.
val AskedText = Type.title.copy(fontSize = 21.sp, lineHeight = 29.sp)
val AskedInCard = Type.title.copy(fontSize = 18.sp, lineHeight = 25.sp)
val AskedInChat = Type.body.copy(fontSize = 17.sp, fontWeight = FontWeight.Medium)
private val GroupTitle = Type.callout.copy(fontWeight = FontWeight.SemiBold)

// The size of a time's text at the normal text size, in dp.
private val TIME_TEXT = Type.meta.fontSize.value.dp

// What the ring at the start of a row says. Its colour is the state; a plain task is muted.
enum class RingState(val label: String?) {
    Task(null),
    NeedsYou("Needs you"),
    Working("Working"),
    Ready("Ready"),
    Done("Done")
}

@Composable
fun RingState.color(): Color = when (this) {
    RingState.Task -> av.fgMuted
    RingState.NeedsYou -> av.needsYou
    RingState.Working -> av.agent
    RingState.Ready, RingState.Done -> av.ok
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
        ) { if (state == RingState.Done) AvIcon("check", null, Tokens.iconSm, tint = state.color()) }
    }
}

// What stands before a row's title: a ring, a time, or nothing with the title still in line with the ringed rows.
sealed interface RowLead {
    data class Ring(val state: RingState) : RowLead

    // The square of a row that is picked with others.
    data class Tick(val on: Boolean) : RowLead

    data class Time(val text: String) : RowLead

    // What kind of thing the row opens, such as a source under an answer. A fault is red.
    data class Icon(val name: String, val fault: Boolean = false) : RowLead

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
// text button in place of the time. lined is the row of a long list: lower, with its parts on one
// middle and a line under it.
@OptIn(ExperimentalFoundationApi::class)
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
    start: RowSwipe? = null,
    end: RowSwipe? = null,
    trailing: (@Composable () -> Unit)? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
) {
    val actions = swipeActions(listOfNotNull(start, end))
    val body = @Composable {
        MenuBox(menu, Modifier.background(if (selected) av.selected else rowFill())) { hold ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = lowest(lined))
                    .combinedClickable(onLongClickLabel = "More", onLongClick = hold, onClick = onClick)
                    .semantics { customActions = actions }.padding(end = Tokens.listPad)
            ) {
                Lead(lead, onRing, ringLabel, place(lined || lead is RowLead.Icon), lined)
                RowText(title, line, wraps, Modifier.weight(1f).then(place(lined || alone(lead, time))), lined)
                if (time != null) SideTime(time, place(lined).padding(start = Tokens.sp6))
                if (trailing != null) Box(place(middle = true)) { trailing() }
            }
            LineUnder(lined)
        }
    }
    Box(modifier) { Swiped(start, end, body) }
}

private fun lowest(lined: Boolean) = if (lined) Tokens.rowLined else Tokens.rowOne

@Composable
private fun BoxScope.LineUnder(lined: Boolean) {
    if (lined) Divider(Modifier.align(Alignment.BottomCenter).padding(horizontal = Tokens.listPad))
}

private fun alone(lead: RowLead, time: CharSequence?) =
    time == null && lead !is RowLead.Ring && lead !is RowLead.Tick && lead !is RowLead.Time

// A part with nothing beside it to share a baseline with stands in the middle, as the icon and the arrow do.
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
    row: @Composable BoxScope.(hold: (() -> Unit)?) -> Unit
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
private fun RowText(
    words: CharSequence,
    line: CharSequence?,
    wraps: Boolean,
    modifier: Modifier = Modifier,
    lined: Boolean = false
) {
    val title = words as? AnnotatedString ?: AnnotatedString(words.toString())
    Column(modifier.padding(vertical = if (lined) Tokens.sp6 else Tokens.sp4)) {
        val style = if (lined) Type.body else RowTitle
        Text(title, style = style, color = av.fg, maxLines = TITLE_LINES, overflow = TextOverflow.Ellipsis)
        if (line.isNullOrEmpty()) return@Column
        val under = line as? AnnotatedString ?: AnnotatedString(line.toString())
        if (wraps) {
            Text(under, style = Type.meta, color = av.fgMuted)
        } else {
            Text(
                under,
                style = Type.meta,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

// The width of a clock time. It grows with the text, so a time is never cut and what stands beside it stays in line.
@Composable
fun timeWidth(style: TextStyle) = with(LocalDensity.current) { Tokens.timeW * (style.fontSize.toDp() / TIME_TEXT) }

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
    lined: Boolean = false
) {
    when (lead) {
        RowLead.Blank -> Spacer(Modifier.width(Tokens.ringText))
        RowLead.None -> Spacer(Modifier.width(Tokens.listPad))
        is RowLead.Time -> {
            val wide = timeWidth(Type.meta)
            Box(modifier.padding(start = Tokens.listPad, end = Tokens.sp6).width(wide)) { SideTime(lead.text) }
        }
        is RowLead.Icon -> Box(modifier.padding(start = Tokens.listPad, end = Tokens.sp8)) {
            AvIcon(lead.name, null, Tokens.iconMd, tint = if (lead.fault) av.err else av.fgMuted)
        }
        is RowLead.Tick -> LeadTap(onRing, ringLabel, Type.body, Tokens.sp4.takeIf { !lined }, modifier) {
            TickBox(lead.on, it)
        }
        is RowLead.Ring -> if (lined) {
            RingTap(lead.state, modifier, onRing, ringLabel, top = null)
        } else {
            RingTap(lead.state, onTap = onRing, label = ringLabel)
        }
    }
}

// The ring at the start of a row or of an item's page, on the middle of the first line of text in style that starts
// top under the edge, or in the middle of its touch target, which is the whole start, without a top.
@Composable
fun RingTap(
    state: RingState,
    modifier: Modifier = Modifier,
    onTap: (() -> Unit)? = null,
    label: String = COMPLETE,
    style: TextStyle = Type.body,
    top: Dp? = Tokens.sp4
) = LeadTap(onTap, label, style, top, modifier) { StateRing(state, it) }

@Composable
private fun TickBox(on: Boolean, modifier: Modifier = Modifier) = Box(modifier.size(Tokens.icon), Alignment.Center) {
    val shape = RoundedCornerShape(percent = TICK_CORNER)
    val look = if (on) {
        Modifier.background(av.primary, shape)
    } else {
        Modifier.border(Tokens.stroke, av.fgMuted, shape)
    }
    Box(Modifier.size(Tokens.iconSm).then(look), Alignment.Center) {
        if (on) AvIcon("check", null, Tokens.size2xs, tint = av.onPrimary)
    }
}

@Composable
private fun LeadTap(
    onTap: (() -> Unit)?,
    label: String,
    style: TextStyle,
    top: Dp?,
    modifier: Modifier = Modifier,
    mark: @Composable (Modifier) -> Unit
) {
    val drop = with(LocalDensity.current) { (style.lineHeight.toDp() - Tokens.icon) / 2 }
    val tap = onTap?.let { Modifier.clickable(onClickLabel = label, onClick = it) } ?: Modifier
    val side = if (top == null) Alignment.CenterStart else Alignment.TopStart
    Box(modifier.width(Tokens.ringText).heightIn(min = Tokens.touch).then(tap), contentAlignment = side) {
        val under = top?.let { it + drop.coerceAtLeast(0.dp) } ?: 0.dp
        mark(Modifier.padding(start = Tokens.listPad, top = under))
    }
}

// A step to tick: a ring and its whole text, grey once done. The whole row ticks it.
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
        color = if (done) av.fgMuted else av.fg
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

// The heading over a group of rows. A long press offers what hold does to the whole group.
@Composable
fun GroupHeading(text: String, modifier: Modifier = Modifier, hold: List<RowSwipe> = emptyList()) {
    if (hold.isEmpty()) return HeadingText(text, modifier)
    val haptic = LocalHapticFeedback.current
    MenuBox(holdMenu(hold), modifier) { open ->
        val press = Modifier.heightIn(min = Tokens.touch).pointerInput(Unit) {
            detectTapGestures(onLongPress = {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                open?.invoke()
            })
        }
        HeadingText(text, press, hold)
    }
}

@Composable
private fun HeadingText(text: String, modifier: Modifier = Modifier, hold: List<RowSwipe> = emptyList()) {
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
        style = GroupTitle,
        color = av.fg
    )
}

// The title of a page that stands under its bar and scrolls away with the rest.
@Composable
fun PageHeading(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.fillMaxWidth().semantics { heading() }.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    style = PageTitle,
    color = av.fg
)

// The small grey heading over a group of lined rows.
@Composable
fun QuietHeading(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.fillMaxWidth().semantics { heading() }.padding(horizontal = Tokens.listPad)
        .padding(top = Tokens.sp10 + Tokens.gapXs, bottom = Tokens.sp4),
    style = Type.subheadline,
    color = av.fgMuted
)

// A grey line under lined rows that leads to another page: "All of today".
@Composable
fun LeadLine(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().clickable(onClick = onClick).padding(Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    Text(text, style = Type.body, color = av.fgMuted)
}

// The heading of a group that folds, such as a project of Sessions: a tap folds it, and + adds to it. A long press
// offers what hold does to the whole group.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FoldHeading(
    text: String,
    onFold: () -> Unit,
    addLabel: String,
    onAdd: (() -> Unit)?,
    modifier: Modifier = Modifier,
    hold: List<RowSwipe> = emptyList()
) = MenuBox(holdMenu(hold), modifier.padding(top = Tokens.sp4)) { open ->
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(
            text,
            Modifier.weight(1f).heightIn(min = Tokens.touch)
                .combinedClickable(onClickLabel = "Fold", onLongClick = open, onClick = onFold)
                .semantics { heading() }.padding(start = Tokens.listPad).wrapContentHeight(),
            style = Type.headline,
            color = av.fg,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (onAdd != null) IconBtn("add", addLabel, onAdd, Modifier.padding(end = Tokens.sp2), iconSize = Tokens.icon)
    }
}

// The same group while it is folded, on one line: its name, what is in it that you have not seen, and its age.
@Composable
fun FoldedRow(text: String, note: CharSequence, onOpen: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(onClickLabel = "Show", onClick = onOpen)
        .padding(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(
        text,
        Modifier.weight(1f),
        style = RowTitle,
        color = av.fg,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
    SideTime(note)
    AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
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

// The thin line that joins a row to the rows set in under it, as a chat to its builds. It is drawn over
// the rows, whose own fill would hide it. Solid, so the pieces that meet do not get darker there.
@Composable
internal fun linkColor() = av.fg.copy(alpha = LINK_ALPHA).compositeOver(av.bg)

// On the row above: from under its ring, or from its title when it has none, to the end of its row.
internal fun Modifier.linkDown(color: Color, ring: Boolean) = drawWithContent {
    drawContent()
    val x = LINK_X.toPx()
    val top = if (ring) ringMiddle() + (Tokens.icon / 2 + Tokens.sp2).toPx() else Tokens.sp6.toPx()
    drawLine(color, Offset(x, top), Offset(x, size.height), Tokens.stroke.toPx())
}

// On a row under it, which it also sets in: down from the row above, round to its ring, and on to the next one.
internal fun Modifier.linkedRow(color: Color, last: Boolean) = drawWithContent {
    drawContent()
    val x = LINK_X.toPx()
    val y = ringMiddle()
    val r = Tokens.radius.toPx()
    val line = Path().apply {
        moveTo(x, 0f)
        lineTo(x, y - r)
        arcTo(Rect(x, y - r * 2, x + r * 2, y), startAngleDegrees = 180f, sweepAngleDegrees = -90f, false)
        lineTo((UNDER + Tokens.listPad - RING_GAP).toPx(), y)
        if (!last) {
            moveTo(x, y - r)
            lineTo(x, size.height)
        }
    }
    drawPath(line, color, style = Stroke(Tokens.stroke.toPx()))
}.padding(start = UNDER)

// The middle of a row's ring, which is the middle of its title's first line.
private fun DrawScope.ringMiddle() = Tokens.sp4.toPx() + maxOf(Type.body.lineHeight.toPx(), Tokens.icon.toPx()) / 2

private const val LINK_ALPHA = 0.2f

// How far a linked row stands in.
private val UNDER = Tokens.ringText - Tokens.listPad
private val LINK_X = Tokens.listPad + Tokens.icon / 2
private val RING_GAP = Tokens.sp2 + Tokens.gapXs
