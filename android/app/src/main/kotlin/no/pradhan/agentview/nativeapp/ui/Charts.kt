package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// Charts (web/src/ui/charts), following docs/design-system.md, section Charts.
data class ChartPoint(val day: String, val value: Double)
data class ChartSeries(val key: String, val label: String = "", val color: Color, val points: List<ChartPoint>)
data class ChartMarker(val day: String, val kind: String, val label: String = "")
data class BarRow(val key: String, val label: String, val value: Double)
data class CurvePoint(val label: String, val values: List<Double?>)
data class CurveLine(val label: String, val color: Color)
data class PairRow(val key: String, val label: String, val values: List<Double?>)

private val LINE = Tokens.sp1
private val SPARK_LINE = Tokens.stroke
private val MARKER = Tokens.sp1 * 5
private val RING = Tokens.sp1
private val BAR_H = Tokens.sp5
private val SPARK_W = Tokens.sp16 * 2
private val SPARK_H = Tokens.sp12
private const val AREA_ALPHA = 0.16f
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private val CHART_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun chartDay(day: String) = runCatching { LocalDate.parse(day).format(CHART_DAY) }.getOrDefault(day)
private fun epochDay(day: String) = runCatching { LocalDate.parse(day).toEpochDay() }.getOrDefault(0L)

@Composable
fun chartColor(i: Int) = listOf(
    av.chart1,
    av.chart2,
    av.chart3,
    av.chart4,
    av.chart5,
    av.chart6
).getOrElse(i) { av.fgMuted }

// Plot geometry as fractions of the plot (x 0..1 by time, y 0.05..0.95 with the high at the top), the same as web's
// linePlot.
// On log, equal vertical distances are equal percentage moves; a series with a value at or below zero stays linear.
class LinePlot(val days: List<String>, val lo: Double, val hi: Double, log: Boolean = false) {
    private val t0 = days.firstOrNull()?.let(::epochDay) ?: 0L
    private val tSpan = if (days.size > 1) epochDay(days.last()) - t0 else 0L
    private val f: (Double) -> Double = if (log && lo > 0) { v -> kotlin.math.ln(v) } else { v -> v }
    private val flo = f(lo)
    private val span = (f(hi) - flo).let { if (it == 0.0) 1.0 else it }
    fun x(day: String): Float = if (tSpan == 0L) 0.5f else ((epochDay(day) - t0).toFloat() / tSpan)
    fun y(v: Double): Float = (0.95 - (f(v) - flo) / span * 0.9).toFloat()
}

fun linePlot(series: List<ChartSeries>, baseline: Double? = null, log: Boolean = false): LinePlot {
    val pts = series.flatMap { it.points }
    val values = pts.map { it.value } + listOfNotNull(baseline)
    return LinePlot(pts.map { it.day }.distinct().sorted(), values.minOrNull() ?: 0.0, values.maxOrNull() ?: 0.0, log)
}

// Moves label positions apart so neighbours are at least gap apart, keeping each within 0..max and the input order.
fun spreadLabels(ys: List<Float>, gap: Float, max: Float): List<Float> {
    val order = ys.indices.sortedBy { ys[it] }
    val p = order.map { ys[it] }.toMutableList()
    for (k in 1 until p.size) p[k] = maxOf(p[k], p[k - 1] + gap)
    for (k in p.indices.reversed()) p[k] = maxOf(0f, minOf(p[k], if (k < p.size - 1) p[k + 1] - gap else max))
    val out = ys.toMutableList()
    order.forEachIndexed { k, i -> out[i] = p[k] }
    return out
}

fun valueOn(points: List<ChartPoint>, day: String): Double? {
    var v: Double? = null
    for (p in points) {
        if (p.day > day) break
        v = p.value
    }
    return v
}

fun nearestDay(days: List<String>, frac: Float): String? {
    if (days.isEmpty()) return null
    val t0 = epochDay(days.first())
    val t = t0 + frac * (epochDay(days.last()) - t0)
    return days.minBy { kotlin.math.abs(epochDay(it) - t) }
}

private fun DrawScope.linePath(points: List<Pair<Float, Float>>, color: Color, width: Float, dashed: Boolean = false) {
    if (points.isEmpty()) return
    val path = Path()
    points.forEachIndexed { i, (x, y) ->
        if (i == 0) {
            path.moveTo(
                x * size.width,
                y * size.height
            )
        } else {
            path.lineTo(x * size.width, y * size.height)
        }
    }
    if (points.size == 1) path.relativeLineTo(1f, 0f)
    drawPath(
        path,
        color,
        style = Stroke(
            width,
            cap = StrokeCap.Round,
            join = StrokeJoin.Round,
            pathEffect = if (dashed) PathEffect.dashPathEffect(floatArrayOf(width * 3, width * 2)) else null
        )
    )
}

private fun DrawScope.triangle(cx: Float, cy: Float, r: Float, up: Boolean, fill: Color, ring: Color, ringW: Float) {
    val p = Path().apply {
        if (up) {
            moveTo(cx, cy - r)
            lineTo(cx + r, cy + r * 0.8f)
            lineTo(cx - r, cy + r * 0.8f)
        } else {
            moveTo(cx, cy + r)
            lineTo(cx + r, cy - r * 0.8f)
            lineTo(cx - r, cy - r * 0.8f)
        }
        close()
    }
    drawPath(p, ring, style = Stroke(ringW * 2, join = StrokeJoin.Round))
    drawPath(p, fill)
}

@Composable
fun Swatch(color: Color, modifier: Modifier = Modifier) = Box(
    modifier.size(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusSm)).background(color)
)

// A row of swatch and name per series, above a plot with more than 3 series.
@Composable
fun Legend(series: List<ChartSeries>, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        series.forEach { s ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Swatch(s.color)
                Text(s.label, style = Type.caption, color = av.fg)
            }
        }
    }
}

// An empty or loading chart: one plain line in place of the plot.
@Composable
fun ChartEmpty(modifier: Modifier = Modifier, text: String = "Nothing to show") = Text(
    text,
    modifier.padding(vertical = Tokens.sp4),
    style = Type.caption,
    color = av.fgMuted
)

@Composable
fun ChartLoading(modifier: Modifier = Modifier, text: String = "Loading") = Text(
    text,
    modifier.padding(vertical = Tokens.sp4).semantics { contentDescription = text },
    style = Type.caption,
    color = av.fgMuted
)

// The one quiet axis: two end labels, start and end dates under a plot (or high and low stacked when vertical).
@Composable
fun Axis(start: String, end: String, modifier: Modifier = Modifier, vertical: Boolean = false) {
    if (vertical) {
        Column(modifier.fillMaxHeight(), verticalArrangement = Arrangement.SpaceBetween) {
            Text(start, style = Type.caption.merge(tnum), color = av.fgMuted)
            Text(end, style = Type.caption.merge(tnum), color = av.fgMuted)
        }
    } else {
        Row(modifier.fillMaxWidth()) {
            Text(start, Modifier.weight(1f), style = Type.caption, color = av.fgMuted)
            Text(end, style = Type.caption, color = av.fgMuted)
        }
    }
}

data class TooltipRow(val key: String, val value: String, val label: String = "", val color: Color? = null)

// The tap readout: a title (the date) and one row per series with its swatch, name and value.
@Composable
fun ChartTooltip(
    title: String,
    rows: List<TooltipRow>,
    modifier: Modifier = Modifier,
    notes: List<String> = emptyList()
) {
    Column(
        modifier.background(av.raised, RoundedCornerShape(Tokens.radiusSm)).padding(Tokens.sp2),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp1),
    ) {
        Text(title, style = Type.caption, color = av.fgMuted)
        rows.forEach { r ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
                verticalAlignment = Alignment.CenterVertically
            ) {
                r.color?.let { Swatch(it) }
                if (r.label.isNotEmpty()) Text(r.label, style = Type.caption, color = av.fg)
                Text(r.value, style = Type.caption.merge(tnum), color = av.fg)
            }
        }
        notes.forEach { Text(it, style = Type.caption, color = av.fg) }
    }
}

// A line chart over time: one quiet baseline, min/max labels, start/end dates, direct end labels for up to 3 labelled
// series (else a legend row), buy/sell triangles on the first series and a readout while a finger is on the plot.
// area fills under a single series (AreaChart); more series stay plain lines.
@Composable
fun LineChart(
    series: List<ChartSeries>,
    format: (Double) -> String,
    label: String,
    markers: List<ChartMarker> = emptyList(),
    baseline: Double? = null,
    log: Boolean = false,
    area: Boolean = false
) {
    val shown = series.filter { it.points.isNotEmpty() }
    val plot = remember(shown, baseline, log) { linePlot(shown, baseline, log) }
    if (plot.days.isEmpty()) {
        ChartEmpty(text = "No values in this range")
        return
    }
    val named = shown.filter { it.label.isNotEmpty() }
    val legend = named.size > 3
    var touch by remember { mutableStateOf<String?>(null) }
    val base = av.chartGrid
    val cross = av.fgMuted
    val markerFill = av.fg
    val ring = av.bg
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        if (legend) Legend(named)
        Text(format(plot.hi), style = Type.caption.merge(tnum), color = av.fgMuted)
        BoxWithConstraints(Modifier.fillMaxWidth().height(Tokens.spark)) {
            val h = maxHeight
            Canvas(
                Modifier.fillMaxWidth().height(
                    Tokens.spark
                ).semantics { contentDescription = label }.pointerInput(plot) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        touch = nearestDay(plot.days, (down.position.x / size.width).coerceIn(0f, 1f))
                        while (true) {
                            val ev = awaitPointerEvent()
                            val c = ev.changes.firstOrNull() ?: break
                            if (!c.pressed) break
                            touch = nearestDay(plot.days, (c.position.x / size.width).coerceIn(0f, 1f))
                        }
                        touch = null
                    }
                },
            ) {
                val by = plot.y(baseline ?: plot.lo) * size.height
                if (area && shown.size == 1 && shown[0].points.size > 1) {
                    val pts = shown[0].points
                    val fill = Path().apply {
                        pts.forEachIndexed { i, p ->
                            val px = plot.x(p.day) * size.width
                            val py = plot.y(p.value) * size.height
                            if (i == 0) moveTo(px, py) else lineTo(px, py)
                        }
                        lineTo(plot.x(pts.last().day) * size.width, by)
                        lineTo(plot.x(pts.first().day) * size.width, by)
                        close()
                    }
                    drawPath(fill, shown[0].color.copy(alpha = AREA_ALPHA))
                }
                drawLine(base, Offset(0f, by), Offset(size.width, by), 1.dp.toPx())
                shown.forEach { s ->
                    linePath(
                        s.points.map { plot.x(it.day) to plot.y(it.value) },
                        s.color,
                        LINE.toPx()
                    )
                }
                touch?.let { d ->
                    val x = plot.x(d) * size.width
                    drawLine(
                        cross,
                        Offset(x, 0f),
                        Offset(x, size.height),
                        1.dp.toPx()
                    )
                }
                val first = shown.first().points
                markers.forEach { m ->
                    val v = valueOn(first, m.day) ?: return@forEach
                    triangle(
                        plot.x(m.day) * size.width,
                        plot.y(v) * size.height,
                        MARKER.toPx() / 2,
                        m.kind == "buy",
                        markerFill,
                        ring,
                        RING.toPx()
                    )
                }
            }
            val labelY = spreadLabels(named.map { plot.y(it.points.last().value) }, 0.14f, 1f)
            if (!legend) {
                named.forEachIndexed { i, s ->
                    val y = h * labelY[i]
                    Row(
                        Modifier.align(
                            Alignment.TopEnd
                        ).offset(
                            y = y - Tokens.sp6
                        ).background(
                            ring.copy(alpha = 0.85f),
                            RoundedCornerShape(Tokens.radiusSm)
                        ).padding(horizontal = Tokens.sp1),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp1),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Swatch(s.color)
                        Text(s.label, style = Type.caption, color = av.fg)
                    }
                }
            }
            touch?.let { d ->
                ChartTooltip(
                    chartDay(d),
                    shown.mapNotNull { s ->
                        valueOn(s.points, d)?.let { TooltipRow(s.key, format(it), s.label, s.color) }
                    },
                    Modifier.align(if (plot.x(d) > 0.5f) Alignment.TopStart else Alignment.TopEnd),
                    markers.filter { it.day == d && it.label.isNotEmpty() }.map { it.label },
                )
            }
        }
        Text(format(plot.lo), style = Type.caption.merge(tnum), color = av.fgMuted)
        Axis(chartDay(plot.days.first()), chartDay(plot.days.last()))
    }
}

// Signed horizontal bars around one zero line, gains in ok and losses in err, each with its signed value. With
// onSelect each row is a 48dp target that opens its key.
@Composable
fun BarChart(rows: List<BarRow>, format: (Double) -> String, label: String, onSelect: ((String) -> Unit)? = null) {
    if (rows.isEmpty()) {
        ChartEmpty()
        return
    }
    val lo = minOf(0.0, rows.minOf { it.value })
    val hi = maxOf(0.0, rows.maxOf { it.value })
    val span = if (hi - lo == 0.0) 1.0 else hi - lo
    val zero = (-lo / span).toFloat()
    val ok = av.gain
    val err = av.loss
    val base = av.chartGrid
    Column(Modifier.semantics { contentDescription = label }, verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        rows.forEach { r ->
            val text = "${if (r.value > 0) "+" else ""}${format(r.value)}"
            Row(
                modifier = pickRow(onSelect, r.key),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                Text(r.label, Modifier.width(Tokens.leadWidth * 3), style = Type.caption, color = av.fg, maxLines = 1)
                Canvas(Modifier.weight(1f).height(BAR_H)) {
                    val zx = zero * size.width
                    val bw = (kotlin.math.abs(r.value) / span).toFloat() * size.width
                    val x0 = if (r.value < 0) zx - bw else zx
                    val rad = Tokens.sp2.toPx().coerceAtMost(bw / 2)
                    if (bw > 0f) {
                        val p = Path().apply {
                            addRoundRect(
                                androidx.compose.ui.geometry.RoundRect(
                                    androidx.compose.ui.geometry.Rect(x0, 0f, x0 + bw, size.height),
                                    topLeft = if (r.value < 0) {
                                        androidx.compose.ui.geometry.CornerRadius(
                                            rad
                                        )
                                    } else {
                                        androidx.compose.ui.geometry.CornerRadius.Zero
                                    },
                                    bottomLeft = if (r.value < 0) {
                                        androidx.compose.ui.geometry.CornerRadius(
                                            rad
                                        )
                                    } else {
                                        androidx.compose.ui.geometry.CornerRadius.Zero
                                    },
                                    topRight = if (r.value > 0) {
                                        androidx.compose.ui.geometry.CornerRadius(
                                            rad
                                        )
                                    } else {
                                        androidx.compose.ui.geometry.CornerRadius.Zero
                                    },
                                    bottomRight = if (r.value > 0) {
                                        androidx.compose.ui.geometry.CornerRadius(
                                            rad
                                        )
                                    } else {
                                        androidx.compose.ui.geometry.CornerRadius.Zero
                                    },
                                )
                            )
                        }
                        drawPath(p, if (r.value < 0) err else ok)
                    }
                    drawLine(base, Offset(zx, 0f), Offset(zx, size.height), 1.dp.toPx())
                }
                Text(
                    text,
                    style = Type.caption.merge(tnum),
                    color = when { r.value > 0 -> ok
                        r.value < 0 -> err
                        else -> av.fg }
                )
            }
        }
    }
}

// One row per category with a bar per series from zero and a legend row; tapping a row reads out its values.
@Composable
fun PairBars(rows: List<PairRow>, series: List<CurveLine>, format: (Double) -> String, label: String) {
    if (rows.isEmpty()) {
        ChartEmpty()
        return
    }
    val hi = rows.flatMap { it.values }.maxOf { maxOf(0.0, it ?: 0.0) }.takeIf { it > 0 } ?: 1.0
    var open by remember { mutableStateOf<String?>(null) }
    Column(Modifier.semantics { contentDescription = label }, verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Legend(series.map { ChartSeries(it.label, it.label, it.color, emptyList()) })
        rows.forEach { r ->
            Column(Modifier.fillMaxWidth().clickable { open = if (open == r.key) null else r.key }) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
                ) {
                    Text(
                        r.label,
                        Modifier.width(Tokens.leadWidth * 3),
                        style = Type.caption,
                        color = av.fg,
                        maxLines = 1
                    )
                    Canvas(Modifier.weight(1f).height(BAR_H + Tokens.sp1 * 3)) {
                        val h = (size.height - Tokens.sp1.toPx()) / series.size.coerceAtLeast(1)
                        series.forEachIndexed { i, s ->
                            val w = (maxOf(0.0, r.values.getOrNull(i) ?: 0.0) / hi).toFloat() * size.width
                            if (w > 0f) {
                                drawRoundRect(
                                    s.color,
                                    Offset(0f, i * (h + Tokens.sp1.toPx())),
                                    androidx.compose.ui.geometry.Size(w, h),
                                    androidx.compose.ui.geometry.CornerRadius(Tokens.sp1.toPx())
                                )
                            }
                        }
                    }
                }
                if (open == r.key) {
                    Text(
                        series.mapIndexed { i, s -> "${s.label} ${r.values.getOrNull(i)?.let(format) ?: "-"}" }
                            .joinToString(" · "),
                        Modifier.padding(start = Tokens.leadWidth * 3 + Tokens.sp3),
                        style = Type.caption.merge(tnum),
                        color = av.fgMuted,
                    )
                }
            }
        }
    }
}

data class ShareSlice(val key: String, val label: String, val value: Double, val share: Double)

// Shares of a whole as one split bar and a swatch row: label, value and percent per share; replaces a donut.
@Composable
fun ShareBar(
    label: String,
    rows: List<ShareSlice>,
    format: (Double) -> String,
    modifier: Modifier = Modifier,
    min: Int = 2
) {
    if (rows.size < min) return
    Column(modifier) {
        Row(
            Modifier.fillMaxWidth().padding(
                top = Tokens.sp3
            ).height(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusPill)),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp1)
        ) {
            rows.forEachIndexed { i, r ->
                Box(
                    Modifier.weight(r.share.toFloat().coerceAtLeast(0.005f)).fillMaxHeight().background(chartColor(i))
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = Tokens.sp2),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(label, style = Type.label, color = av.fgMuted)
            rows.forEachIndexed { i, r ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Swatch(chartColor(i))
                    Text(r.label, style = Type.caption, color = av.fg)
                    Text(format(r.value), style = Type.caption.merge(tnum), color = av.fgMuted)
                    Text("${Math.round(r.share * 100)}%", style = Type.caption.merge(tnum), color = av.fgMuted)
                }
            }
        }
    }
}

// A small trend line with no axis, ok or err by the period's direction, muted when unknown.
@Composable
fun Sparkline(closes: List<Double>, up: Boolean?, modifier: Modifier = Modifier) {
    val color = when (up) { true -> av.gain
        false -> av.loss
        null -> av.fgMuted }
    Canvas(modifier.size(SPARK_W, SPARK_H)) {
        val c = closes
        if (c.size < 2) return@Canvas
        val lo = c.min()
        val span = (c.max() - lo).takeIf { it != 0.0 } ?: 1.0
        linePath(
            c.mapIndexed { i, v -> i.toFloat() / (c.size - 1) to (0.95 - (v - lo) / span * 0.9).toFloat() },
            color,
            SPARK_LINE.toPx()
        )
    }
}

// Evenly spaced categories (VIX tenors), one line per value column: the first solid with dots, later ones dashed.
@Composable
fun CurveChart(points: List<CurvePoint>, lines: List<CurveLine>, format: (Double) -> String, label: String) {
    val all = points.flatMap { it.values }.filterNotNull()
    if (all.isEmpty() || lines.isEmpty()) {
        ChartEmpty(text = "No values yet")
        return
    }
    val lo = all.min()
    val hi = all.max()
    val span = if (hi - lo == 0.0) 1.0 else hi - lo
    fun x(i: Int) = if (points.size > 1) i.toFloat() / (points.size - 1) else 0.5f
    fun y(v: Double) = (0.95 - (v - lo) / span * 0.9).toFloat()
    val base = av.chartGrid
    val ring = av.bg
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text(format(hi), style = Type.caption.merge(tnum), color = av.fgMuted)
        BoxWithConstraints(Modifier.fillMaxWidth().height(Tokens.spark)) {
            val h = maxHeight
            Canvas(Modifier.fillMaxWidth().height(Tokens.spark).semantics { contentDescription = label }) {
                drawLine(base, Offset(0f, 0.95f * size.height), Offset(size.width, 0.95f * size.height), 1.dp.toPx())
                lines.forEachIndexed { col, l ->
                    linePath(
                        points.mapIndexedNotNull { i, p -> p.values.getOrNull(col)?.let { x(i) to y(it) } },
                        l.color,
                        LINE.toPx(),
                        dashed = col > 0
                    )
                }
                points.forEachIndexed { i, p ->
                    val v = p.values.firstOrNull() ?: return@forEachIndexed
                    val c = Offset(x(i) * size.width, y(v) * size.height)
                    drawCircle(ring, MARKER.toPx() / 2 + RING.toPx(), c)
                    drawCircle(lines[0].color, MARKER.toPx() / 2, c)
                }
            }
            lines.forEachIndexed { col, l ->
                val at = if (col == 0) points.size - 1 else 0
                val v = points.getOrNull(at)?.values?.getOrNull(col) ?: return@forEachIndexed
                Row(
                    Modifier.align(
                        if (col == 0) Alignment.TopEnd else Alignment.TopStart
                    ).offset(
                        y = h * y(v) + if (y(v) < 0.3f) Tokens.sp3 else -Tokens.sp8
                    ).background(
                        ring.copy(alpha = 0.85f),
                        RoundedCornerShape(Tokens.radiusSm)
                    ).padding(horizontal = Tokens.sp1),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp1),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Swatch(l.color)
                    Text(l.label, style = Type.caption, color = av.fg)
                }
            }
        }
        Text(format(lo), style = Type.caption.merge(tnum), color = av.fgMuted)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            points.forEach { Text(it.label, style = Type.caption, color = av.fgMuted) }
        }
    }
}

data class HeatTile(
    val key: String,
    val value: Double,
    val symbol: String,
    val pct: String,
    val step: Int,
    val title: String
)
data class HeatRect(
    val key: String,
    val x: Double,
    val y: Double,
    val w: Double,
    val h: Double,
    val tile: HeatTile,
    val label: String
)

private const val GAP = 2.0
private fun textWidth(t: String) = t.length * 7.0 + 8

// Symbol and day % from 56x36 dp, the symbol alone from 32x20 dp, nothing below or when the text would not fit whole.
fun tileLabel(w: Double, h: Double, symbol: String, pct: String): String = when {
    w >= 56 && h >= 36 && w >= textWidth(symbol) && w >= textWidth(pct) -> "full"
    w >= 32 && h >= 20 && w >= textWidth(symbol) -> "symbol"
    else -> "none"
}

// Lays the tiles out one gap larger than the box and trims a gap off each tile's right and bottom, so tiles sit GAP
// apart and flush with the box.
fun heatLayout(tiles: List<HeatTile>, width: Double, height: Double): List<HeatRect> {
    val by = tiles.associateBy { it.key }
    return treemap(tiles.map { Tile(it.key, it.value) }, width + GAP, height + GAP).map { r ->
        val tile = by.getValue(r.key)
        val w = maxOf(0.0, r.w - GAP)
        val h = maxOf(0.0, r.h - GAP)
        HeatRect(r.key, r.x, r.y, w, h, tile, tileLabel(w, h, tile.symbol, tile.pct))
    }
}

@Composable
fun heatColor(step: Int) = when (step) {
    -3 -> av.heatLoss3
    -2 -> av.heatLoss2
    -1 -> av.heatLoss1
    1 -> av.heatGain1
    2 -> av.heatGain2
    3 -> av.heatGain3
    else -> av.heat0
}

// Tiles sized by value and coloured by heat step; a tap opens the tile, a long press shows its title under the map.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Treemap(tiles: List<HeatTile>, label: String, onOpen: (String) -> Unit) {
    var readout by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        BoxWithConstraints(Modifier.fillMaxWidth().semantics { contentDescription = label }) {
            val width = maxWidth.value.toDouble()
            val height = (width * 0.55).coerceIn(260.0, 440.0)
            val rects = remember(tiles, width) { heatLayout(tiles, width, height) }
            Box(Modifier.fillMaxWidth().height(height.dp)) {
                rects.forEach { r ->
                    Box(
                        Modifier.offset(
                            r.x.dp,
                            r.y.dp
                        ).size(
                            r.w.dp,
                            r.h.dp
                        ).clip(RoundedCornerShape(Tokens.radiusSm)).background(heatColor(r.tile.step))
                            .combinedClickable(
                                onClickLabel = r.tile.title,
                                onLongClick = { readout = r.tile.title }
                            ) { onOpen(r.key) }
                            .semantics { contentDescription = r.tile.title },
                        contentAlignment = Alignment.Center,
                    ) {
                        if (r.label != "none") {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(r.tile.symbol, style = Type.caption, color = av.heatInk, maxLines = 1)
                                if (r.label == "full") {
                                    Text(
                                        r.tile.pct,
                                        style = Type.caption.merge(tnum),
                                        color = av.heatInk,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        readout?.let { Text(it, style = Type.caption.merge(tnum), color = av.fg) }
    }
}

private val LEGEND = listOf(1.0 to "-2%", 2.0 to "-1%", 3.5 to "0", 5.0 to "+1%", 6.0 to "+2%")

// The seven heat steps as one bar with the -2% to +2% ticks under it.
@Composable
fun HeatLegend() {
    Column(
        Modifier.fillMaxWidth().semantics { contentDescription = "Day change colours: -2% to +2%" },
        verticalArrangement = Arrangement.spacedBy(Tokens.sp1)
    ) {
        Row(Modifier.fillMaxWidth().height(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusSm))) {
            (-3..3).forEach { s -> Box(Modifier.weight(1f).fillMaxHeight().background(heatColor(s))) }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val w = maxWidth
            LEGEND.forEach { (at, text) ->
                Text(
                    text,
                    Modifier.offset(x = w * (at / 7).toFloat() - Tokens.sp3),
                    style = Type.caption.merge(tnum),
                    color = av.fgMuted,
                    maxLines = 1
                )
            }
        }
    }
}

// Squarified treemap geometry, the same as shared/finance/world treemap (shared/fixtures cases in WorldLogicTest).
@Serializable
data class Tile(val key: String, val value: Double)

@Serializable
data class Rect(val key: String, val x: Double, val y: Double, val w: Double, val h: Double)

private const val CENTS = 100.0
private fun r2(n: Double) = Math.round(n * CENTS) / CENTS

private fun worst(row: List<Double>, side: Double): Double {
    val s = row.fold(0.0) { a, b -> a + b }
    return maxOf(side * side * row.max() / (s * s), s * s / (side * side * row.min()))
}

// Squarified treemap: tiles with a positive value, biggest first, laid out in rows along the shorter side.
fun treemap(tiles: List<Tile>, width: Double, height: Double): List<Rect> {
    val items = tiles.filter { it.value > 0 }.sortedByDescending { it.value }
    val total = items.fold(0.0) { a, t -> a + t.value }
    if (total == 0.0 || width <= 0 || height <= 0) return emptyList()
    val areas = items.map { it.value * width * height / total }
    val out = mutableListOf<Rect>()
    var x = 0.0
    var y = 0.0
    var w = width
    var h = height
    var i = 0
    while (i < items.size) {
        val side = minOf(w, h)
        val row = mutableListOf(areas[i])
        var j = i + 1
        while (j < items.size && worst(row + areas[j], side) <= worst(row, side)) row.add(areas[j++])
        val thick = row.fold(0.0) { a, b -> a + b } / side
        val across = w >= h
        var at = if (across) y else x
        row.forEachIndexed { k, area ->
            val len = area / thick
            val key = items[i + k].key
            out.add(
                if (across) {
                    Rect(
                        key,
                        r2(x),
                        r2(at),
                        r2(thick),
                        r2(len)
                    )
                } else {
                    Rect(key, r2(at), r2(y), r2(len), r2(thick))
                }
            )
            at += len
        }
        if (across) {
            x += thick
            w -= thick
        } else {
            y += thick
            h -= thick
        }
        i = j
    }
    return out
}

private fun pickRow(onSelect: ((String) -> Unit)?, key: String): Modifier =
    if (onSelect == null) Modifier else Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable { onSelect(key) }
