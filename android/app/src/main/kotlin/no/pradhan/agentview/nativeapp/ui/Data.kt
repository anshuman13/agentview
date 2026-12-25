package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import androidx.compose.material3.Text as M3Text

// Tabs, Table, Progress and Spinner (docs/design-system.md).

data class TabItem(val id: String, val label: String)

// With plain the open tab is only darker and heavier: no line under it and none under the row.
@Composable
fun Tabs(
    items: List<TabItem>,
    selected: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    plain: Boolean = false
) {
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).selectableGroup().padding(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            for (t in items) {
                OneTab(t, t.id == selected, plain) { onSelect(t.id) }
            }
        }
        if (!plain) HorizontalDivider(thickness = Tokens.hairline, color = av.border)
    }
}

@Composable
private fun OneTab(t: TabItem, on: Boolean, plain: Boolean, onClick: () -> Unit) {
    val c = av
    val style = if (!plain) Type.subheadline else if (on) Type.headline else Type.body
    Column(
        Modifier.width(IntrinsicSize.Max).heightIn(min = Tokens.touch)
            .selectable(on, role = Role.Tab, onClick = onClick),
        verticalArrangement = Arrangement.Bottom
    ) {
        Box(Modifier.weight(1f, fill = false).padding(vertical = Tokens.sp6), contentAlignment = Alignment.Center) {
            M3Text(t.label, style = style, color = if (on) c.fg else c.fgMuted, maxLines = 1)
        }
        if (!plain) TabLine(on)
    }
}

@Composable
private fun TabLine(on: Boolean) = Box(
    Modifier.fillMaxWidth().height(Tokens.strokeBold).clip(CircleShape)
        .background(if (on) av.fg else av.bg.copy(alpha = 0f))
)

// The views of a page as pills, all in sight: with large text they go on to a second line.
@Composable
fun PillTabs(items: List<TabItem>, selected: String?, onSelect: (String) -> Unit, modifier: Modifier = Modifier) =
    FlowRow(
        modifier.fillMaxWidth().selectableGroup().padding(horizontal = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) { for (t in items) Pill(t.label, t.id == selected) { onSelect(t.id) } }

// One of a few, all in sight side by side over the whole width.
@Composable
fun Segmented(items: List<TabItem>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().height(IntrinsicSize.Min).selectableGroup().clip(CircleShape).background(av.sunken)
) {
    for (t in items) Segment(t.label, t.id == selected, { onSelect(t.id) }, Modifier.weight(1f))
}

@Composable
private fun Segment(label: String, on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) = Box(
    modifier.fillMaxHeight().heightIn(min = Tokens.touch).padding(Tokens.sp2).clip(CircleShape)
        .background(if (on) av.selected else Color.Transparent)
        .selectable(on, role = Role.RadioButton, onClick = onClick),
    contentAlignment = Alignment.Center
) {
    M3Text(
        label,
        style = if (on) Type.callout else Type.subheadline,
        color = if (on) av.fgStrong else av.fgMuted,
        textAlign = TextAlign.Center
    )
}

@Composable
private fun Pill(label: String, on: Boolean, onClick: () -> Unit) = Box(
    Modifier.heightIn(min = Tokens.touch).clip(CircleShape).selectable(on, role = Role.Tab, onClick = onClick),
    contentAlignment = Alignment.Center
) {
    Box(
        Modifier.heightIn(min = Tokens.controlSm + Tokens.sp2).clip(CircleShape)
            .background(if (on) av.selected else Color.Transparent).padding(horizontal = Tokens.sp6),
        contentAlignment = Alignment.Center
    ) {
        M3Text(
            label,
            style = if (on) Type.callout else Type.subheadline,
            color = if (on) av.fgStrong else av.fgMuted,
            maxLines = 1
        )
    }
}

enum class ColumnAlign { Start, End, Center }
data class TableColumn(val header: String, val weight: Float = 1f, val align: ColumnAlign = ColumnAlign.Start)

private fun ColumnAlign.text() = when (this) { ColumnAlign.Start -> TextAlign.Start
    ColumnAlign.End -> TextAlign.End
    ColumnAlign.Center -> TextAlign.Center }

@Composable
fun Table(columns: List<TableColumn>, rows: List<List<String>>, modifier: Modifier = Modifier, empty: String? = null) {
    val c = av

    @Composable
    fun Line(cells: List<String>, header: Boolean) = Row(
        Modifier.fillMaxWidth().padding(vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        columns.forEachIndexed { i, col ->
            M3Text(
                cells.getOrElse(i) { "" },
                Modifier.weight(col.weight),
                style = if (header) Type.subheadline.copy(fontWeight = FontWeight.SemiBold) else Type.subheadline,
                color = c.fg,
                textAlign = col.align.text(),
            )
        }
    }
    Column(modifier.fillMaxWidth()) {
        Line(columns.map { it.header }, header = true)
        HorizontalDivider(thickness = Tokens.hairline, color = c.border)
        if (rows.isEmpty() && empty != null) {
            M3Text(
                empty,
                Modifier.fillMaxWidth().padding(vertical = Tokens.sp6),
                style = Type.subheadline,
                color = c.fgMuted,
                textAlign = TextAlign.Center
            )
        }
        rows.forEachIndexed { i, r ->
            Line(r, header = false)
            if (i < rows.lastIndex) HorizontalDivider(thickness = Tokens.hairline, color = c.border)
        }
    }
}

enum class ProgressTone { Accent, Ok, Neutral }

fun ProgressTone.color(c: AvColors) = when (this) { ProgressTone.Accent -> c.primary
    ProgressTone.Ok -> c.ok
    ProgressTone.Neutral -> c.fgMuted }

fun progressFraction(value: Float, max: Float = 1f): Float = if (max <= 0f) 0f else (value / max).coerceIn(0f, 1f)

@Composable
fun Progress(
    value: Float,
    modifier: Modifier = Modifier,
    max: Float = 1f,
    small: Boolean = false,
    tone: ProgressTone = ProgressTone.Accent
) {
    val m = modifier.fillMaxWidth().height(if (small) Tokens.strokeBold else Tokens.sp2).clip(CircleShape)
    val c = av
    LinearProgressIndicator(
        { progressFraction(value, max) },
        m,
        color = tone.color(c),
        trackColor = c.hover,
        strokeCap = StrokeCap.Round,
        gapSize = 0.dp,
        drawStopIndicator = {}
    )
}

// A neutral spinner for a short load, never the accent. Longer work shows WorkArc.
@Composable
fun Spinner(modifier: Modifier = Modifier) =
    CircularProgressIndicator(
        modifier.size(Tokens.iconMd),
        color = av.fgMuted,
        strokeWidth = Tokens.strokeBold
    )

// StatTile, Meter, KeyValueList and TimelineRow: the web ui/stats twins. statChange and meterState follow
// shared/fixtures/stat-change.json and meter-state.json (StatsTest).

enum class StatTone { Gain, Loss, Flat, None }

data class StatChange(val text: String, val tone: StatTone)

private const val TENTHS_PER_UNIT = 1000.0
private const val TENTHS = 10

fun statChange(value: Double, base: Double?): StatChange {
    val b = base?.takeIf { it != 0.0 && it.isFinite() }
    val known = b != null && value.isFinite()
    val tenths = if (known) Math.round((value - b!!) * TENTHS_PER_UNIT / kotlin.math.abs(b)) else 0L
    val a = kotlin.math.abs(tenths)
    return when {
        !known -> StatChange("", StatTone.None)
        tenths == 0L -> StatChange("0.0%", StatTone.Flat)
        tenths > 0 -> StatChange("+${a / TENTHS}.${a % TENTHS}%", StatTone.Gain)
        else -> StatChange("-${a / TENTHS}.${a % TENTHS}%", StatTone.Loss)
    }
}

enum class MeterLevel { Ok, Near, Over }

data class MeterState(val fraction: Float, val level: MeterLevel)

const val METER_NEAR = 0.9
private const val PERCENT = 100

fun meterState(value: Double, limit: Double, near: Double = METER_NEAR): MeterState {
    if (!(limit > 0.0) || !value.isFinite()) return MeterState(0f, MeterLevel.Ok)
    val raw = value / limit
    val level = when {
        raw >= 1.0 -> MeterLevel.Over
        raw >= near -> MeterLevel.Near
        else -> MeterLevel.Ok
    }
    return MeterState(raw.coerceIn(0.0, 1.0).toFloat(), level)
}

fun StatTone.color(c: AvColors) = when (this) {
    StatTone.Gain -> c.gain
    StatTone.Loss -> c.loss
    StatTone.Flat, StatTone.None -> c.fgMuted
}

// One number with its label and the change that explains it; the change carries a sign, never colour alone. tone
// colours the value itself, for a number that is a gain or loss on its own.
@Composable
fun StatTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    change: StatChange? = null,
    note: String? = null,
    tone: StatTone? = null
) {
    val c = av
    Column(modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text(label, style = Type.caption, color = c.fgMuted)
        val valueColor = tone?.takeIf { it == StatTone.Gain || it == StatTone.Loss }?.color(c) ?: c.fg
        Text(value, style = Type.title, color = valueColor)
        val text = change?.text.orEmpty()
        if (text.isNotEmpty() || note != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                if (text.isNotEmpty()) Text(text, style = Type.subheadline, color = change!!.tone.color(c))
                if (note != null) Text(note, style = Type.subheadline, color = c.fgMuted)
            }
        }
    }
}

@Composable
fun Meter(
    label: String,
    value: Double,
    modifier: Modifier = Modifier,
    limit: Double = 100.0,
    amount: String? = null,
    meta: String? = null,
    mark: Double? = null,
    near: Double = METER_NEAR
) {
    val c = av
    val s = meterState(value, limit, near)
    val fill = when (s.level) {
        MeterLevel.Ok -> c.primary
        MeterLevel.Near -> c.warn
        MeterLevel.Over -> c.err
    }
    val shown = amount ?: "${Math.round(s.fraction * PERCENT)}%"
    Column(
        modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "$label $shown" },
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, style = Type.body, color = c.fg)
            Text(shown, style = Type.body, color = c.fgMuted)
        }
        Box(Modifier.fillMaxWidth().height(Tokens.sp4), contentAlignment = Alignment.CenterStart) {
            Box(Modifier.fillMaxWidth().height(Tokens.sp2).clip(CircleShape).background(c.hover)) {
                Box(Modifier.fillMaxWidth(s.fraction).height(Tokens.sp2).clip(CircleShape).background(fill))
            }
            if (mark != null) {
                Row(Modifier.fillMaxWidth()) {
                    Box(Modifier.fillMaxWidth(meterState(mark, limit).fraction))
                    Box(Modifier.width(Tokens.hairline).height(Tokens.sp4).background(c.fgMuted))
                }
            }
        }
        if (meta != null) Text(meta, style = Type.caption, color = c.fgMuted)
    }
}

class BarPart(val color: Color, val share: Float)

// A small part still shows as a sliver.
private const val LEAST_PART = 0.005f

// The parts of a whole side by side in one thin bar. It says nothing on its own: rows or a legend under it name them.
@Composable
fun PartBar(parts: List<BarPart>, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().height(Tokens.sp4).clip(CircleShape),
    horizontalArrangement = Arrangement.spacedBy(Tokens.gapXs)
) {
    parts.forEach { p ->
        Box(Modifier.weight(p.share.coerceAtLeast(LEAST_PART)).fillMaxHeight().background(p.color))
    }
}

enum class KeyValueTone { Gain, Loss, Muted }

data class KeyValueItem(val label: String, val value: String, val tone: KeyValueTone? = null)

@Composable
fun KeyValueList(items: List<KeyValueItem>, modifier: Modifier = Modifier) {
    val c = av
    Column(modifier.fillMaxWidth()) {
        items.forEach { item ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = Tokens.touch).padding(horizontal = Tokens.listPad)
                    .semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
            ) {
                Text(
                    item.label,
                    Modifier.weight(1f),
                    style = Type.body,
                    color = c.fgMuted,
                )
                val color = when (item.tone) {
                    KeyValueTone.Gain -> c.gain
                    KeyValueTone.Loss -> c.loss
                    KeyValueTone.Muted -> c.fgMuted
                    null -> c.fg
                }
                Text(item.value, style = Type.body, color = color, textAlign = TextAlign.End)
            }
        }
    }
}

@Composable
fun TimelineRow(
    time: String,
    title: String,
    modifier: Modifier = Modifier,
    meta: String? = null,
    icon: String? = null,
    last: Boolean = false,
    selected: Boolean = false,
    onClick: (() -> Unit)? = null
) {
    val c = av
    val click = if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier
    Row(
        modifier.fillMaxWidth().height(IntrinsicSize.Min)
            .heightIn(min = if (meta == null) Tokens.rowOne else Tokens.rowTwo)
            .background(if (selected) c.selected else Color.Transparent)
            .then(click).semantics(mergeDescendants = true) {}
            .padding(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text(
            time,
            Modifier.width(Tokens.sp24 * LocalDensity.current.fontScale.coerceAtLeast(1f)).padding(top = Tokens.sp6),
            style = Type.subheadline,
            color = c.fgMuted,
            maxLines = 1
        )
        TimelineRail(icon, last)
        Column(Modifier.weight(1f).padding(vertical = Tokens.sp6)) {
            Text(title, style = Type.body, color = c.fg)
            if (meta != null) {
                Text(meta, style = Type.meta, color = c.metaFg)
            }
        }
    }
}

@Composable
private fun TimelineRail(icon: String?, last: Boolean) {
    val c = av
    Column(
        Modifier.width(if (icon != null) Tokens.iconSm else Tokens.sp8).fillMaxHeight(),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (icon != null) {
            AvIcon(icon, null, Tokens.iconSm, Modifier.padding(top = Tokens.sp6), tint = c.fgMuted)
        } else {
            Box(
                Modifier.padding(top = Tokens.sp6 + Tokens.sp4).size(Tokens.sp4).clip(CircleShape).background(c.fgMuted)
            )
        }
        if (!last) Box(Modifier.weight(1f).width(Tokens.hairline).background(c.border))
    }
}

// The least height of a step in the timeline: below the 48dp touch size, since a turn has many and they are secondary.
val railRowH = 40.dp

// One line of a chat's step timeline (web .tr-tl-row): an 8dp status dot, centred on the first railRowH line, on a
// hairline rail that runs the row's height, a still ring around a running dot (never a pulse), then the row's content.
@Composable
fun RailRow(
    dot: Color,
    ring: Color?,
    label: String,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val c = av
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Box(Modifier.width(Tokens.dot + Tokens.sp2).fillMaxHeight(), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.fillMaxHeight().width(Tokens.hairline).background(c.border))
            Box(Modifier.height(railRowH), contentAlignment = Alignment.Center) {
                Box(
                    Modifier.size(Tokens.dot + Tokens.sp2).clip(CircleShape).background(ring ?: Color.Transparent)
                        .semantics { contentDescription = label },
                    contentAlignment = Alignment.Center
                ) { Box(Modifier.size(Tokens.dot).clip(CircleShape).background(dot)) }
            }
        }
        Column(Modifier.weight(1f).padding(start = Tokens.sp4), content = content)
    }
}
