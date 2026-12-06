package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SMALL_PRICE = 10
private const val SMALL_PRICE_DECIMALS = 4
private const val TILE_W_STEPS = 28
private const val PRICE_W_STEPS = 19
private const val MOVERS_SHOWN = 5
private const val SECTOR_NAME_STEPS = 3
private const val BAR_H_STEPS = 5
private const val MIN_BAR_SCALE = 0.01
private const val TRILLION = 1e12
private const val BILLION = 1e9

// Markets view (web/src/finance/Markets.tsx): the macro strip, one section per index region with day, 1M, YTD, 1Y and a
// 3-month sparkline, biggest companies, movers and US sectors.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun fmt(
    n: Double,
    d: Int
) = NumberFormat.getNumberInstance(NB).apply {
    minimumFractionDigits = d
    maximumFractionDigits = d
}.format(n)
private fun num(n: Double) = fmt(n, if (Math.abs(n) < SMALL_PRICE) SMALL_PRICE_DECIMALS else 2)
private fun pctText(n: Double?) = if (n == null) "-" else "${if (n > 0) "+" else ""}${fmt(n, 2)}%"
private fun lastText(r: WorldRow) = r.last?.let { if (r.kind == "rate") "${fmt(it, 2)}%" else num(it) } ?: "-"
private fun noData(r: WorldRow) = if (r.status == "unavailable") "No data from IB" else "Not synced yet"
private fun tags(
    r: WorldRow
) = listOfNotNull(r.via, r.label, r.day?.takeIf { r.stale }?.let { "quote from $it" }).joinToString(" · ")
private fun whenText(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private fun shown(r: WorldRow) = r.status == "ok" && r.last != null
private val TILE_W = Tokens.sp2 * TILE_W_STEPS
private val PRICE_W = Tokens.sp2 * PRICE_W_STEPS

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

fun LazyListScope.markets(
    world: WorldView?,
    error: String,
    companiesView: String,
    onCompaniesView: (String) -> Unit,
    watchlist: List<WorldRow>,
    onOpen: (String) -> Unit
) {
    item(
        key = "world-error"
    ) { ErrorHint(error.takeIf { it.isNotEmpty() }?.let { "Could not load markets: $it" } ?: "") }
    if (world == null) {
        if (error.isEmpty()) item(key = "world-loading") { Loading("Loading markets…") }
        return
    }
    item(key = "macro") { MacroStrip(world.macro, onOpen) }
    world.regions.filter { it.rows.isNotEmpty() }.forEach { s -> region(s, onOpen) }
    if (world.companies.rows.isNotEmpty()) companies(world.companies, companiesView, onCompaniesView, onOpen)
    moversSection(world, watchlist, onOpen)
    if (world.sectors.rows.isNotEmpty()) item(key = "sectors") { Sectors(world, onOpen) }
}

// Movers: top 5 gainers and losers by day % among the biggest companies and watchlist stocks.
private fun LazyListScope.moversSection(world: WorldView, watchlist: List<WorldRow>, onOpen: (String) -> Unit) {
    val m = movers(world, MOVERS_SHOWN, watchlist)
    item(key = "movers-h") { Head("Movers", world.companies) }
    listOf("gainers" to ("Top gainers" to m.gainers), "losers" to ("Top losers" to m.losers)).forEach { (id, p) ->
        val (label, rows) = p
        item(key = "movers-$id") {
            Column {
                Text(
                    label,
                    style = Type.label,
                    color = av.fgMuted,
                    modifier = Modifier.padding(
                        start = Tokens.listPad,
                        end = Tokens.listPad,
                        top = Tokens.sp4,
                        bottom = Tokens.sp2
                    )
                )
                if (rows.isEmpty()) {
                    Text(
                        "None",
                        style = Type.caption,
                        color = av.fgMuted,
                        modifier = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)
                    )
                }
            }
        }
        lazyGroup(rows, { "mover:$id:${it.key}" }) { r -> MoverRow(r, onOpen) }
    }
}

@Composable
private fun MoverRow(r: WorldRow, onOpen: (String) -> Unit) = ListRow(
    r.symbol,
    r.name,
    fitState = true,
    state = {
        Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
            Text("${lastText(r)} ${r.currency}", style = Type.subheadline.merge(tnum), color = av.fg)
            Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day))
        }
    },
    onClick = { onOpen(r.key) },
)

private val SECTOR_RANGES = listOf("day" to "Day", "m1" to "1M", "ytd" to "YTD")
private val SECTOR_NAME_W = Tokens.sp20 * SECTOR_NAME_STEPS
private val BAR_H = Tokens.sp1 * BAR_H_STEPS

// US sectors: signed bars from a centre line, scaled to the largest change in the chosen range; a row opens the ETF.
@Composable
private fun Sectors(world: WorldView, onOpen: (String) -> Unit) {
    var range by rememberSaveable { mutableStateOf("day") }
    val rows = sectorRows(world, range)
    val max = maxOf(rows.maxOfOrNull { Math.abs(it.value ?: 0.0) } ?: 0.0, MIN_BAR_SCALE)
    val gain = av.gain
    val loss = av.loss
    val axis = av.border
    Column {
        Head("US sectors", world.sectors)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
        ) {
            SECTOR_RANGES.forEach { (v, label) -> Chip(label, { range = v }, on = range == v) }
        }
        rows.forEach { r ->
            Row(
                Modifier.fillMaxWidth().clickable {
                    onOpen(
                        r.key
                    )
                }.padding(horizontal = Tokens.listPad, vertical = Tokens.sp3)
                    .semantics(
                        mergeDescendants = true
                    ) { contentDescription = "${r.name} (${r.symbol}) ${pctText(r.value)}" },
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    r.name,
                    style = Type.caption,
                    color = av.fg,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.width(SECTOR_NAME_W)
                )
                Canvas(Modifier.weight(1f).height(BAR_H)) {
                    val mid = size.width / 2
                    drawLine(axis, Offset(mid, 0f), Offset(mid, size.height), strokeWidth = 1f)
                    r.value?.let { v ->
                        val w = (Math.abs(v) / max * mid).toFloat()
                        drawRect(
                            if (v < 0) loss else gain,
                            topLeft = Offset(if (v < 0) mid - w else mid, 0f),
                            size = Size(w, size.height)
                        )
                    }
                }
                Text(
                    pctText(r.value),
                    style = Type.caption.merge(tnum),
                    color = tone(r.value),
                    modifier = Modifier.widthIn(min = Tokens.sp2 * 14),
                    textAlign = TextAlign.End
                )
            }
        }
    }
}

private fun capText(n: Double?) = when {
    n == null -> "-"
    n >= TRILLION ->
        "$" + NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 2 }.format(n / TRILLION) + "T"
    else -> "$" + NumberFormat.getNumberInstance(NB).format(Math.round(n / BILLION)) + "B"
}
private fun shortDate(
    day: String?
) = day?.let {
    runCatching {
        LocalDate.parse(it).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH))
    }.getOrDefault(it)
} ?: "-"
private fun heatTile(r: WorldRow) = HeatTile(
    r.key,
    r.cap ?: 0.0,
    r.symbol,
    pctText(r.changes.day),
    heatStep(r.changes.day),
    "${r.name}: ${r.last?.let { "${num(it)} ${r.currency}" } ?: "-"}, ${pctText(r.changes.day)}",
)

// Biggest companies: a Heatmap / Table switch, the treemap by market cap with its legend, or rows sorted by cap.
private fun LazyListScope.companies(s: WorldSection, view: String, onView: (String) -> Unit, onOpen: (String) -> Unit) {
    val rows = s.rows.sortedByDescending { it.cap ?: -1.0 }
    item(key = "companies-h") {
        Column {
            Head("Biggest companies", s)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                listOf(
                    "heatmap" to "Heatmap",
                    "table" to "Table"
                ).forEach { (v, label) -> Chip(label, { onView(v) }, on = view == v) }
            }
        }
    }
    if (view == "table") {
        lazyGroup(rows, { "company:${it.key}" }) { r -> CompanyRow(r, onOpen) }
    } else {
        item(key = "companies-heat") {
            val sized = rows.filter { it.status == "ok" && it.cap != null }
            val notSized = rows.size - sized.size
            // Ends 16dp above the next header, as the macro strip and the grouped cards do.
            Column(
                Modifier.fillMaxWidth().padding(
                    start = Tokens.listPad,
                    end = Tokens.listPad,
                    top = Tokens.sp2,
                    bottom = Tokens.sp8
                ),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                HeatLegend()
                if (sized.isNotEmpty()) {
                    Treemap(
                        sized.map(::heatTile),
                        "Biggest companies by market cap, coloured by day change",
                        onOpen
                    )
                } else {
                    Text("No market caps yet", style = Type.caption, color = av.fgMuted)
                }
                Text(
                    "Size: shares outstanding as of ${shortDate(
                        s.sharesAsOf
                    )}${if (notSized > 0) " · $notSized not sized" else ""}",
                    style = Type.caption,
                    color = av.fgMuted
                )
            }
        }
    }
}

@Composable
private fun CompanyRow(r: WorldRow, onOpen: (String) -> Unit) {
    val extra = tags(r)
    val meta = if (shown(r)) {
        buildAnnotatedString {
            append(listOf(r.country, capText(r.cap)).filter { it.isNotEmpty() }.joinToString(" · "))
            append(" · YTD ")
            pushStyle(SpanStyle(color = tone(r.changes.ytd), fontFeatureSettings = "tnum"))
            append(pctText(r.changes.ytd))
            pop()
            if (extra.isNotEmpty()) append("\n$extra")
        }
    } else {
        listOfNotNull(
            r.country.ifEmpty {
                null
            },
            extra.ifEmpty { null },
            noDataText(r.status, r.reason)
        ).joinToString("\n")
    }
    ListRow(
        r.name,
        meta,
        fitState = true,
        metaLines = 3,
        state = if (shown(r)) {
            {
                Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                    Text("${lastText(r)} ${r.currency}", style = Type.subheadline.merge(tnum), color = av.fg)
                    Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day))
                }
            }
        } else {
            null
        },
        onClick = { onOpen(r.key) },
    )
}

@Composable
private fun Head(label: String, s: WorldSection) {
    SectionHeader(label, action = {
        Text(s.asOf?.let { "as of ${whenText(it)}" } ?: "not synced yet", style = Type.caption, color = av.fgMuted)
    })
    s.error?.let { e ->
        val hint = syncErrorHint(e)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvIcon("error", null, Tokens.iconSm, tint = av.err)
            Text(
                "Last sync failed: $e${if (hint.isNotEmpty()) ". $hint" else ""}",
                style = Type.caption,
                color = av.err
            )
        }
    }
}

@Composable
private fun MacroStrip(s: WorldSection, onOpen: (String) -> Unit) {
    Column {
        Head("Macro", s)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(
                rememberScrollState()
            ).padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp8),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
        ) { s.rows.forEach { MacroTile(it, onOpen) } }
    }
}

@Composable
private fun MacroTile(r: WorldRow, onOpen: (String) -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val extra = tags(r)
    Column(
        Modifier.width(TILE_W).clip(shape).border(Tokens.hairline, av.border, shape).clickable {
            onOpen(r.key)
        }.padding(horizontal = Tokens.sp5, vertical = Tokens.sp3),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp1),
    ) {
        Text(r.name, style = Type.caption, color = av.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (shown(r)) {
            Text(lastText(r), style = Type.callout.merge(tnum), color = av.fg, maxLines = 1)
            Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day), maxLines = 1)
            if (extra.isNotEmpty()) {
                Text(
                    extra,
                    style = Type.caption,
                    color = av.fgMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        } else {
            Text(noData(r), style = Type.caption, color = av.fgMuted, maxLines = 2)
        }
    }
}

private fun LazyListScope.region(s: WorldSection, onOpen: (String) -> Unit) {
    val name = s.name ?: ""
    item(key = "region-h:$name") { Head(name, s) }
    lazyGroup(s.rows, { "region:$name:${it.key}" }) { r -> IndexRow(r, onOpen) }
}

@Composable
private fun IndexRow(r: WorldRow, onOpen: (String) -> Unit) {
    val extra = tags(r)
    val c = r.changes
    val meta = if (shown(r)) {
        buildAnnotatedString {
            // No-break spaces keep each label with its value and each separator with the pair before it, so a wrap
            // only falls after a separator.
            listOf("1M" to c.m1, "YTD" to c.ytd, "1Y" to c.y1).forEachIndexed { i, (label, v) ->
                if (i > 0) append("\u00A0· ")
                append("$label\u00A0")
                pushStyle(SpanStyle(color = tone(v), fontFeatureSettings = "tnum"))
                append(pctText(v))
                pop()
            }
            if (extra.isNotEmpty()) append("\n$extra")
        }
    } else {
        listOfNotNull(extra.ifEmpty { null }, noDataText(r.status, r.reason)).joinToString("\n")
    }
    ListRow(
        r.name,
        meta,
        fitState = true,
        metaLines = 3,
        state = if (shown(r)) {
            {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    SparkChart(r.spark, Modifier.semantics { contentDescription = "${r.name}, 3 months" })
                    Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                        Text(lastText(r), style = Type.subheadline.merge(tnum), color = av.fg)
                        Text(pctText(c.day), style = Type.caption.merge(tnum), color = tone(c.day))
                    }
                }
            }
        } else {
            null
        },
        onClick = { onOpen(r.key) },
    )
}
