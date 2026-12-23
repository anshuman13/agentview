package no.pradhan.agentview.nativeapp.finance.markets

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.PriceRow
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.HeatLegend
import no.pradhan.agentview.nativeapp.ui.HeatTile
import no.pradhan.agentview.nativeapp.ui.Hint
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Treemap
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val MOVERS_SHOWN = 5
private const val TRILLION = 1e12
private const val BILLION = 1e9

// The lists of stocks under Markets, each on its own page: the biggest companies as a heat map or a table, the movers
// of the latest session, and the US sectors.
private val NB = Locale.forLanguageTag("nb-NO")

@Composable
internal fun MarketList(
    hub: Hub,
    page: FinancePage,
    load: Loaded<WorldView>,
    market: MarketData?,
    acts: MarketActs
) {
    val look by hub.companiesView.view.collectAsStateWithLifecycle()
    val world = load.data
    LazyColumn(Modifier.fillMaxSize()) {
        if (world == null) {
            item(key = "wait") { Waiting("the markets", load.error, acts.onRetry) }
            return@LazyColumn
        }
        when (page) {
            FinancePage.Movers -> moverLists(world, market, acts)
            FinancePage.Sectors -> item(key = "sectors") { SectorChanges(world, acts.onOpen) }
            else -> {
                item(key = "look") { LookChips(look, hub.companiesView::set) }
                companies(world.companies, look, acts)
            }
        }
    }
}

private fun LazyListScope.moverLists(world: WorldView, market: MarketData?, acts: MarketActs) {
    val watched = market?.let { watchMoverRows(it.watchlist, it.quotes) }.orEmpty()
    val m = movers(world, MOVERS_SHOWN, watched)
    listOf("Top gainers" to m.gainers, "Top losers" to m.losers).forEach { (label, rows) ->
        item(key = label) { GroupHeading(label) }
        if (rows.isEmpty()) item(key = "$label-none") { Hint("None") }
        items(rows, key = { "$label:${it.key}" }) { r ->
            PriceRow(r.name.ifEmpty { r.symbol }, "${r.symbol} · ${lastPrice(r)} ${r.currency}", r.changes.day) {
                acts.onOpen(r.key)
            }
        }
    }
}

private val SECTOR_RANGES = listOf("day" to "Day", "m1" to "1M", "ytd" to "YTD")

@Composable
private fun SectorChanges(world: WorldView, onOpen: (String) -> Unit) {
    var range by rememberSaveable { mutableStateOf("day") }
    val rows = sectorRows(world, range)
    Column {
        ChipRow { SECTOR_RANGES.forEach { (v, label) -> Chip(label, { range = v }, on = range == v) } }
        Box(Modifier.padding(horizontal = Tokens.listPad)) {
            BarChart(
                rows.mapNotNull { r -> r.value?.let { BarRow(r.key, r.name, it) } },
                format = { percent(it).removePrefix("+") },
                label = "US sectors, change in percent",
                onSelect = onOpen,
            )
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
    percent(r.changes.day),
    heatStep(r.changes.day),
    "${r.name}: ${r.last?.let { "${priceNumber(it)} ${r.currency}" } ?: "-"}, ${percent(r.changes.day)}",
)

@Composable
private fun LookChips(look: String, onLook: (String) -> Unit) = ChipRow {
    listOf("heatmap" to "Heatmap", "table" to "Table").forEach { (v, label) ->
        Chip(label, { onLook(v) }, on = look == v)
    }
}

private fun LazyListScope.companies(s: WorldSection, look: String, acts: MarketActs) {
    val rows = s.rows.sortedByDescending { it.cap ?: -1.0 }
    if (look == "table") {
        items(rows.filter(::hasPrice), key = { "company:${it.key}" }) { r ->
            PriceRow(r.name, companyLine(r), r.changes.day) { acts.onOpen(r.key) }
        }
        item(key = "companies-nodata") { NoDataLine(rows.filterNot(::hasPrice), acts.onHint) }
    } else {
        item(key = "companies-heat") { CompaniesHeat(s, rows, acts.onOpen) }
    }
}

private fun companyLine(r: WorldRow): String =
    listOf(capText(r.cap), "${lastPrice(r)} ${r.currency}", r.country, priceTags(r)).filter { it.isNotEmpty() }
        .joinToString(" · ")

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
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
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
private fun NoDataLine(rows: List<WorldRow>, hint: (String) -> Unit) {
    if (rows.isEmpty()) return
    val why = rows.joinToString("\n") { "${it.name}: ${noPrice(it)}" }
    Text(
        "No data: ${rows.joinToString(", ") { it.name }}",
        style = Type.caption,
        color = av.fgMuted,
        modifier = Modifier.fillMaxWidth().clickable(onClickLabel = "Show why") { hint(why) }
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    )
}
