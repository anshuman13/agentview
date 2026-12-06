package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.HeatLegend
import no.pradhan.agentview.nativeapp.ui.HeatTile
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sparkline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Treemap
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
private const val MACRO_COLS = 2
private const val PRICE_W_STEPS = 19
private const val MOVERS_SHOWN = 5
private const val SECTOR_NAME_STEPS = 3
private const val BAR_H_STEPS = 5
private const val MIN_BAR_SCALE = 0.01
private const val TRILLION = 1e12
private const val BILLION = 1e9

// Markets view (web/src/finance/Markets.tsx): the macro grid, Indexes for the picked region with last, day, YTD and a
// 3-month sparkline, then biggest companies, movers and US sectors folded closed by default.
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
private fun tags(
    r: WorldRow
) = listOfNotNull(r.via, r.label, r.day?.takeIf { r.stale }?.let { "quote from $it" }).joinToString(" · ")
internal fun marketsTime(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private fun shown(r: WorldRow) = r.status == "ok" && r.last != null
private val PRICE_W = Tokens.sp2 * PRICE_W_STEPS

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

// The page's callbacks: open an instrument, the Heatmap / Table choice, the region, a fold, and a short notice for
// what web shows in a tooltip (macro tags, no-data reasons).
class MarketsActs(
    val open: (String) -> Unit,
    val companies: (String) -> Unit,
    val region: (String) -> Unit,
    val toggle: (String) -> Unit,
    val hint: (String) -> Unit,
)

private class Fold(val count: Int, val open: Boolean, val onToggle: () -> Unit)

fun LazyListScope.markets(
    world: WorldView?,
    error: String,
    companiesView: String,
    look: MarketsLook,
    act: MarketsActs,
    watchlist: List<WorldRow>,
) {
    item(
        key = "world-error"
    ) { ErrorHint(error.takeIf { it.isNotEmpty() }?.let { "Could not load markets: $it" } ?: "") }
    if (world == null) {
        if (error.isEmpty()) item(key = "world-loading") { Loading("Loading markets…") }
        return
    }
    val at = marketsAsOf(world)
    fun fold(id: String, count: Int) = Fold(count, id in look.open) { act.toggle(id) }
    item(key = "macro") { MacroGrid(world.macro, at, act) }
    indexes(world.regions, look.region, at, act)
    if (world.companies.rows.isNotEmpty()) {
        companies(world.companies, companiesView, at, fold("companies", world.companies.rows.size), act)
    }
    moversSection(world, watchlist, at, act) { fold("movers", it) }
    if (world.sectors.rows.isNotEmpty()) {
        val f = fold("sectors", world.sectors.rows.size)
        item(key = "sectors") { Sectors(world, at, f, act.open) }
    }
}

// Movers: top 5 gainers and losers by day % among the biggest companies and watchlist stocks.
private fun LazyListScope.moversSection(
    world: WorldView,
    watchlist: List<WorldRow>,
    at: Long?,
    act: MarketsActs,
    fold: (Int) -> Fold,
) {
    val m = movers(world, MOVERS_SHOWN, watchlist)
    val f = fold(m.gainers.size + m.losers.size)
    item(key = "movers-h") { Head("Movers", world.companies, at, f) }
    if (!f.open) return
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
        lazyGroup(rows, { "mover:$id:${it.key}" }) { r -> MoverRow(r, act.open) }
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
private fun Sectors(world: WorldView, at: Long?, fold: Fold, onOpen: (String) -> Unit) {
    Column {
        Head("US sectors", world.sectors, at, fold)
        if (fold.open) SectorBars(world, onOpen)
    }
}

@Composable
private fun SectorBars(world: WorldView, onOpen: (String) -> Unit) {
    var range by rememberSaveable { mutableStateOf("day") }
    val rows = sectorRows(world, range)
    val max = maxOf(rows.maxOfOrNull { Math.abs(it.value ?: 0.0) } ?: 0.0, MIN_BAR_SCALE)
    val gain = av.gain
    val loss = av.loss
    val axis = av.border
    Column {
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
private fun LazyListScope.companies(s: WorldSection, view: String, at: Long?, fold: Fold, act: MarketsActs) {
    val rows = s.rows.sortedByDescending { it.cap ?: -1.0 }
    val onOpen = act.open
    item(key = "companies-h") {
        Column {
            Head("Biggest companies", s, at, fold)
            if (!fold.open) return@Column
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
            ) {
                listOf(
                    "heatmap" to "Heatmap",
                    "table" to "Table"
                ).forEach { (v, label) -> Chip(label, { act.companies(v) }, on = view == v) }
            }
        }
    }
    if (!fold.open) return
    if (view == "table") {
        lazyGroup(rows.filter(::shown), { "company:${it.key}" }) { r -> CompanyRow(r, onOpen) }
        item(key = "companies-nodata") { NoDataLine(rows.filterNot(::shown), act.hint) }
    } else {
        item(key = "companies-heat") { CompaniesHeat(s, rows, onOpen) }
    }
}

// The treemap by market cap with its legend; ends 16dp above the next header, as the macro grid and the grouped cards
// do.
@Composable
private fun CompaniesHeat(s: WorldSection, rows: List<WorldRow>, onOpen: (String) -> Unit) {
    val sized = rows.filter { it.status == "ok" && it.cap != null }
    val notSized = rows.size - sized.size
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
            Treemap(sized.map(::heatTile), "Biggest companies by market cap, coloured by day change", onOpen)
        } else {
            Text("No market caps yet", style = Type.caption, color = av.fgMuted)
        }
        val note = if (notSized > 0) " · $notSized not sized" else ""
        Text(
            "Size: shares outstanding as of ${shortDate(s.sharesAsOf)}$note",
            style = Type.caption,
            color = av.fgMuted
        )
    }
}

@Composable
private fun CompanyRow(r: WorldRow, onOpen: (String) -> Unit) {
    val meta = buildAnnotatedString {
        append(listOf(r.country, capText(r.cap)).filter { it.isNotEmpty() }.joinToString(" · "))
        append(" · YTD ")
        pushStyle(SpanStyle(color = tone(r.changes.ytd), fontFeatureSettings = "tnum"))
        append(pctText(r.changes.ytd))
        pop()
    }
    ListRow(
        r.name,
        meta,
        fitState = true,
        state = {
            Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                Text("${lastText(r)} ${r.currency}", style = Type.subheadline.merge(tnum), color = av.fg)
                Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day))
            }
        },
        onClick = { onOpen(r.key) },
    )
}

@Composable
private fun Head(label: String, s: WorldSection, at: Long?, fold: Fold? = null) {
    // at is the page header's "as of"; a section names its own time only when it is more than an hour from it.
    val t = s.asOf
    val meta = when {
        t == null -> "not synced yet"
        ownAsOf(at, t) -> "as of ${marketsTime(t)}"
        else -> null
    }
    SectionHeader(
        label,
        count = fold?.count?.toString(),
        open = fold?.open,
        onToggle = fold?.onToggle,
        action = meta?.let { m -> { Text(m, style = Type.caption, color = av.fgMuted) } },
    )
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

// Rows with no data stay out of a grid or table and are named in one muted line; a tap gives each reason.
@Composable
private fun NoDataLine(rows: List<WorldRow>, hint: (String) -> Unit) {
    if (rows.isEmpty()) return
    val why = rows.joinToString("\n") { "${it.name}: ${noDataText(it.status, it.reason)}" }
    Text(
        "No data: ${rows.joinToString(", ") { it.name }}",
        style = Type.caption,
        color = av.fgMuted,
        modifier = Modifier.fillMaxWidth().clickable(onClickLabel = "Show why") { hint(why) }
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    )
}

// Macro: one borderless grid of label, last and day change in even rows; the source tag and the day change in points
// come up on long press and on the instrument page a tap opens.
@Composable
private fun MacroGrid(s: WorldSection, at: Long?, act: MarketsActs) {
    Column(Modifier.padding(bottom = Tokens.sp8)) {
        Head("Macro", s, at)
        s.rows.filter(::shown).chunked(MACRO_COLS).forEach { pair ->
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.sp4),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
            ) {
                pair.forEach { MacroCell(it, act, Modifier.weight(1f)) }
                repeat(MACRO_COLS - pair.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        NoDataLine(s.rows.filterNot(::shown), act.hint)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MacroCell(r: WorldRow, act: MarketsActs, modifier: Modifier = Modifier) {
    val tip = listOfNotNull(tags(r).ifEmpty { null }, r.dayAbs?.let { "Day ${if (it > 0) "+" else ""}${num(it)}" })
        .joinToString(" · ")
    Row(
        modifier.heightIn(min = Tokens.touchMd).combinedClickable(
            onClick = { act.open(r.key) },
            onLongClick = tip.takeIf { it.isNotEmpty() }?.let { { act.hint("${r.name}: $it") } },
        ).padding(horizontal = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    ) {
        Text(
            r.name,
            style = Type.caption,
            color = av.fgMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Column(horizontalAlignment = Alignment.End) {
            Text(lastText(r), style = Type.subheadline.merge(tnum), color = av.fg, maxLines = 1)
            Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day), maxLines = 1)
        }
    }
}

// Indexes: one list for the region picked in the chip row (remembered per device); YTD in the meta, 1M and 1Y on the
// instrument page.
private fun LazyListScope.indexes(regions: List<WorldSection>, pick: String?, at: Long?, act: MarketsActs) {
    val shownRegions = regions.filter { it.rows.isNotEmpty() }
    val region = shownRegions.find { it.name == pick } ?: shownRegions.firstOrNull() ?: return
    item(key = "indexes-h") {
        Column {
            Head("Indexes", region, at)
            ChipRow {
                shownRegions.forEach { r ->
                    val name = r.name ?: ""
                    Chip(name, { act.region(name) }, on = r === region)
                }
            }
        }
    }
    lazyGroup(region.rows.filter(::shown), { "index:${it.key}" }) { r -> IndexRow(r, act.open) }
    item(key = "indexes-nodata") { NoDataLine(region.rows.filterNot(::shown), act.hint) }
}

@Composable
private fun IndexRow(r: WorldRow, onOpen: (String) -> Unit) {
    val c = r.changes
    val meta = buildAnnotatedString {
        append("YTD\u00A0")
        pushStyle(SpanStyle(color = tone(c.ytd), fontFeatureSettings = "tnum"))
        append(pctText(c.ytd))
        pop()
    }
    ListRow(
        r.name,
        meta,
        fitState = true,
        state = {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Sparkline(r.spark.closes, r.spark.up, Modifier.semantics { contentDescription = "${r.name}, 3 months" })
                Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                    Text(lastText(r), style = Type.subheadline.merge(tnum), color = av.fg)
                    Text(pctText(c.day), style = Type.caption.merge(tnum), color = tone(c.day))
                }
            }
        },
        onClick = { onOpen(r.key) },
    )
}
