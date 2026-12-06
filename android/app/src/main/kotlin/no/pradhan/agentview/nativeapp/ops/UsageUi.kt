package no.pradhan.agentview.nativeapp.ops

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.usage
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.PageBody

private const val USAGE_DAYS = 30
private const val WARN_PCT = 90
private const val FULL_PCT = 100
private const val FULL_PCT_F = 100f
private const val GRID_QUARTER = 0.25f
private const val GRID_HALF = 0.5f
private const val GRID_THREE_QUARTERS = 0.75f
private const val FULL_PCT_D = 100.0
private const val BAR_INSET = 0.15f
private const val BAR_WIDTH = 0.7f
private const val ACCOUNT_KEY = "usageAccount"

// Usage (web/src/ops/Usage.tsx): one account at a time, picked in a chip row (remembered, the first by default; no
// row with one account), with its limits, a 7-day line chart and 30-day token bars.
@Composable
fun UsageScreen(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("usage") { hub.usage(USAGE_DAYS) }
    val now = remember(load.data) { System.currentTimeMillis() }
    val accounts = load.data?.accounts ?: emptyList()
    var pick by remember { mutableStateOf(hub.prefs.getString(ACCOUNT_KEY, null)) }
    val shown = accounts.firstOrNull { it.account == pick } ?: accounts.firstOrNull()
    Column(Modifier.fillMaxSize()) {
        PageHeader("Usage", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (load.data == null) {
                    if (load.error.isEmpty()) {
                        item {
                            Loading(
                                "Loading usage…"
                            )
                        }
                    }
                } else if (accounts.isEmpty()) {
                    item {
                        EmptyState(
                            "No Claude accounts or Codex are signed in",
                            icon = "graph",
                            small = false
                        )
                    }
                }
                if (shown != null) {
                    item(key = shown.account) {
                        ShownAccount(accounts, shown, now) {
                            pick = it
                            hub.prefs.edit().putString(ACCOUNT_KEY, it).apply()
                        }
                    }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
}

// The picked account: the chip row when there is more than one, else its name as the section header, then its card.
@Composable
private fun ShownAccount(accounts: List<UsageAccount>, shown: UsageAccount, now: Long, onPick: (String) -> Unit) {
    if (accounts.size > 1) {
        ChipRow { accounts.forEach { a -> Chip(a.name, { onPick(a.account) }, on = a == shown) } }
    } else {
        SectionHeader(shown.name)
    }
    Group {
        Column(Modifier.padding(Tokens.listPad), verticalArrangement = Arrangement.spacedBy(Tokens.sp8)) {
            UsageCard(shown, now)
        }
    }
}

private data class UsageColors(val five: Color, val week: Color, val kinds: List<Color>)

@Composable
private fun usageColors() = av.let {
    UsageColors(
        it.hueBlue,
        it.hueViolet,
        listOf(it.hueBlue, it.hueGreen, it.hueAmber, it.hueTeal)
    )
}

@Composable
private fun UsageCard(a: UsageAccount, now: Long) {
    val colors = usageColors()
    Limits(limitRows(a.latest, now))
    Lines(seriesLines(a.series, now), colors)
    Bars(a.days, colors)
}

@Composable
private fun Limits(rows: List<LimitRow>) {
    if (rows.isEmpty()) {
        Text("No limits sampled yet", style = Type.footnote, color = av.fgMuted)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        // The label and percent sit above the meter, so every meter in the card starts and ends at the same x.
        for (r in rows) Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.label, Modifier.weight(1f), style = Type.subheadline, color = av.fg)
                Text("${r.pct}%", style = Type.subheadline, color = av.fg, textAlign = TextAlign.End)
            }
            Meter(r.pct, Modifier.fillMaxWidth())
            if (r.text.isNotEmpty()) Text(r.text, style = Type.caption, color = av.fgMuted)
        }
    }
}

@Composable
private fun Meter(pct: Int, modifier: Modifier) {
    val fill = if (pct >= WARN_PCT) av.warn else av.accentFill
    Box(
        modifier.height(
            Tokens.sp3
        ).clip(RoundedCornerShape(Tokens.radiusPill)).background(av.sunken).semantics { contentDescription = "$pct%" }
    ) {
        Box(
            Modifier.fillMaxWidth(
                pct.coerceIn(0, FULL_PCT) / FULL_PCT_F
            ).height(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusPill)).background(fill)
        )
    }
}

@Composable
private fun Key(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Box(Modifier.size(Tokens.sp6, Tokens.sp1).clip(RoundedCornerShape(Tokens.radiusPill)).background(color))
        Text(label, style = Type.caption, color = av.fgMuted)
    }
}

@Composable
private fun Lines(lines: UsageLines, colors: UsageColors) {
    if (lines.fiveHour.isEmpty() && lines.week.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            Text("Last 7 days", Modifier.weight(1f), style = Type.caption, color = av.fgMuted)
            Key("5-hour", colors.five)
            Key("Weekly", colors.week)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            LinesPlot(lines, colors, Modifier.weight(1f))
            // The scale: the plot runs from 0% at the bottom to 100% at the top, with a grid line at 50%.
            Column(Modifier.height(Tokens.rowThree), verticalArrangement = Arrangement.SpaceBetween) {
                listOf("100%", "50%", "0%").forEach { Text(it, style = Type.caption, color = av.fgMuted) }
            }
        }
    }
}

@Composable
private fun LinesPlot(lines: UsageLines, colors: UsageColors, modifier: Modifier) {
    val grid = av.border
    Canvas(
        modifier.height(
            Tokens.rowThree
        ).clip(
            RoundedCornerShape(Tokens.radiusSm)
        ).background(av.sunken).semantics { contentDescription = linesSummary(lines) }
    ) {
        val stroke = Tokens.stroke.toPx()
        for (y in listOf(
            GRID_QUARTER,
            GRID_HALF,
            GRID_THREE_QUARTERS
        )) drawLine(grid, Offset(0f, size.height * y), Offset(size.width, size.height * y), 1f)
        fun line(pts: List<UsagePt>, color: Color) {
            if (pts.isEmpty()) return
            val path = Path()
            pts.forEachIndexed { i, p ->
                val y = (1 - minOf(FULL_PCT_D, p.y) / FULL_PCT) * size.height
                val o = Offset((p.x * size.width).toFloat(), y.toFloat())
                if (i == 0) path.moveTo(o.x, o.y) else path.lineTo(o.x, o.y)
            }
            drawPath(path, color, style = Stroke(stroke, join = StrokeJoin.Round))
        }
        line(lines.fiveHour, colors.five)
        line(lines.week, colors.week)
    }
}

@Composable
private fun Bars(days: List<UsageDay>, colors: UsageColors) {
    val bars = remember(days) { dayBars(days) }
    val totals = remember(days) { tokenTotals(days) }
    val summary = remember(days) { barsSummary(days) }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text("Tokens per day, last ${days.size} days", style = Type.caption, color = av.fgMuted)
        Canvas(
            Modifier.fillMaxWidth().height(
                Tokens.spark
            ).clip(
                RoundedCornerShape(Tokens.radiusSm)
            ).background(av.sunken).semantics { contentDescription = summary }
        ) {
            val w = size.width / maxOf(1, bars.size)
            val minPart = Tokens.sp2.toPx()
            bars.forEachIndexed { i, b ->
                var y = size.height
                segmentHeights(b.parts.map { it * size.height }, minPart.toDouble()).forEachIndexed { k, h ->
                    y -= h.toFloat()
                    if (h > 0) {
                        drawRect(colors.kinds[k], Offset(i * w + w * BAR_INSET, y), Size(w * BAR_WIDTH, h.toFloat()))
                    }
                }
            }
        }
        Row {
            Text(axisDay(bars.firstOrNull()?.day), Modifier.weight(1f), style = Type.caption, color = av.fgMuted)
            Text(axisDay(bars.lastOrNull()?.day), style = Type.caption, color = av.fgMuted)
        }
        TOKEN_KINDS.forEachIndexed { k, kind ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                Box(Modifier.size(Tokens.sp5).clip(RoundedCornerShape(Tokens.radiusSm)).background(colors.kinds[k]))
                Text(TOKEN_LABEL[kind].orEmpty(), Modifier.weight(1f), style = Type.footnote, color = av.fg)
                Text(tokens(totals[kind] ?: 0), style = Type.footnote, color = av.fgMuted)
            }
        }
    }
}
