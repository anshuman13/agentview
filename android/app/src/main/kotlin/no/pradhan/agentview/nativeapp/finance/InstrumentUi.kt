package no.pradhan.agentview.nativeapp.finance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SMALL_PRICE = 10
private const val SMALL_PRICE_DECIMALS = 4
private const val SYNC_POLL_MS = 5000L

// The detail page of an index, FX pair, rate, commodity, future or crypto (web/src/finance/Instrument.tsx): price chart
// over
// up to 10 years and key numbers, no earnings or options.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun fixed(n: Double, d: Int) = NumberFormat.getNumberInstance(
    NB
).apply {
    minimumFractionDigits = d
    maximumFractionDigits = d
}.format(n)
private fun num(n: Double) = fixed(n, if (Math.abs(n) < SMALL_PRICE) SMALL_PRICE_DECIMALS else 2)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private fun pct(n: Double?) = if (n == null) "-" else "${if (n > 0) "+" else ""}${fixed(n, 2)}%"
private fun time(t: Long) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private val LONG_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun longDay(day: String) = runCatching { LocalDate.parse(day).format(LONG_DAY) }.getOrDefault(day)
private const val VIX_KEY = "VIX.CBOE"

@Serializable
data class OpenedName(val name: String? = null)

// GET /api/finance/instrument?key=: `stock` is set when the key is a stock or ETF, which opens the stock page instead.
@Serializable
data class InstrumentPage(
    val key: String,
    val row: WorldRow? = null,
    val opened: OpenedName? = null,
    val quote: WorldQuote? = null,
    val bars: List<Bar> = emptyList(),
    val historyFrom: String? = null,
    val status: String = "pending",
    val reason: String? = null,
    val loading: Boolean = false,
    val stock: JsonElement? = null,
)

fun parseInstrument(body: String): InstrumentPage = protocolJson.decodeFromString(InstrumentPage.serializer(), body)

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

// Tracked and opened stocks and ETFs and watchlist symbols get the stock page, the rest the instrument page.
@Composable
fun DetailScreen(
    hub: Hub,
    symbol: String,
    data: FinanceData,
    mine: Boolean,
    market: MarketData?,
    onWatched: () -> Unit,
    onBack: () -> Unit
) {
    val kind = remember(symbol, market) { detailPage(symbol, market?.watchlist?.map { it.symbol } ?: emptyList()) }
    if (kind == "stock") return StockScreen(hub, symbol, data, mine, onBack, onWatched)
    BackHandler(onBack = onBack)
    val (load, reload) = rememberLoad(
        "instrument",
        symbol
    ) { hub.finance.instrument(symbol) }
    val page = load.data
    if ((kind == null && load.error.isNotEmpty() && page == null) || page?.stock != null) {
        return StockScreen(
            hub,
            symbol,
            data,
            mine,
            onBack,
            onWatched
        )
    }
    LaunchedEffect(page) {
        if (page?.loading == true) {
            delay(SYNC_POLL_MS)
            reload()
        }
    }
    val r = page?.row
    val title = r?.symbol?.takeIf { it.isNotEmpty() } ?: symbol
    val name = r?.name?.takeIf { it.isNotEmpty() } ?: page?.opened?.name
    Column(Modifier.fillMaxSize()) {
        PageHeader(title, onBack, subtitle = name?.takeIf { it != title }?.let { n -> { SlotText(n, maxLines = 1) } })
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (page == null) {
                    if (load.error.isEmpty()) {
                        item { Loading("Loading $symbol…") }
                    } else {
                        item {
                            Button(
                                "Retry",
                                reload,
                                Modifier.padding(horizontal = Tokens.listPad),
                                size = ButtonSize.Sm
                            )
                        }
                    }
                } else if (page.status != "ok") {
                    item {
                        Hint(
                            when {
                                page.status == "unavailable" -> "No data from IB${page.reason?.let { " ($it)" } ?: ""}"
                                page.loading -> "Loading history"
                                else -> "Not synced yet"
                            }
                        )
                    }
                } else {
                    instrument(hub, page, market)
                }
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.instrument(
    hub: Hub,
    page: InstrumentPage,
    market: MarketData?
) {
    val r = page.row
    val tags = listOfNotNull(r?.via, r?.label).filter { it.isNotEmpty() }.joinToString(" · ")
    if (tags.isNotEmpty()) item(key = "tags") { Hint(tags) }
    if (page.key == VIX_KEY && market != null) item(key = "vix") { VixTerm(market) }
    item(key = "price") { InstrumentPrice(hub, page) }
    item(key = "keys") { InstrumentKeys(page) }
}

private fun valueText(page: InstrumentPage): (Double) -> String = if (page.row?.kind == "rate") {
    { v ->
        "${fixed(
            v,
            2
        )}%"
    }
} else {
    ::num
}

@Composable
private fun InstrumentPrice(hub: Hub, page: InstrumentPage) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val log by hub.priceScale.log.collectAsStateWithLifecycle()
    val title = page.row?.symbol?.takeIf { it.isNotEmpty() } ?: page.key
    val n = remember(page) { instrumentNumbers(page.input(), System.currentTimeMillis()) }
    val today = localDay(System.currentTimeMillis())
    val series = remember(n, range, today) { priceSeries(n.bars, range, today) }
    val value = valueText(page)
    Column {
        SectionHeader("Price")
        PriceControls(range, log, { range = it }, hub.priceScale::set)
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                series.changeAbs?.let { c ->
                    Text(
                        "${sign(c)}${series.changePct?.let { " ${pct(it)}" } ?: ""}",
                        style = Type.callout.merge(tnum),
                        color = tone(c)
                    )
                }
                if (series.points.isEmpty()) {
                    if (page.loading) {
                        Loading(
                            "Loading history…"
                        )
                    } else {
                        Text("No closes stored yet", style = Type.caption, color = av.fgMuted)
                    }
                } else {
                    LineChart(
                        listOf(
                            ChartSeries(
                                page.key,
                                color = chartColor(0),
                                points = scalePoints(range, series.points).map { ChartPoint(it.day, it.close) }
                            )
                        ),
                        value,
                        "$title closes, $range${if (log) ", log scale" else ""}",
                        log = log,
                    )
                }
                n.historyFrom?.let { Text("History from ${longDay(it)}", style = Type.caption, color = av.fgMuted) }
            }
        }
    }
}

private fun InstrumentPage.input() = InstrumentInput(key, row, quote, bars, historyFrom)

@Composable
private fun InstrumentKeys(page: InstrumentPage) {
    val n = remember(page) { instrumentNumbers(page.input(), System.currentTimeMillis()) }
    val r = page.row
    val value = valueText(page)
    val range52 = if (n.high52 != null && n.low52 != null) "${value(n.low52)} - ${value(n.high52)}" else "-"
    val c = n.changes
    Column {
        SectionHeader("Key numbers")
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp5)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                    Stat(
                        "Last",
                        n.last?.let(value) ?: "-",
                        Modifier.weight(1f),
                        note = n.at?.let {
                            time(it) + if (r?.stale == true && r.day != null) ", quote from ${r.day}" else ""
                        } ?: ""
                    )
                    Stat("Day", pct(c.day), Modifier.weight(1f), tone(c.day), n.dayAbs?.let(::sign) ?: "")
                }
                listOf(
                    listOf("1M" to c.m1, "YTD" to c.ytd),
                    listOf("1Y" to c.y1, "5Y" to c.y5),
                    listOf("10Y" to c.y10)
                ).forEach { pair ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                        pair.forEach { (label, v) -> Stat(label, pct(v), Modifier.weight(1f), tone(v)) }
                        if (pair.size == 1) androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
                    }
                }
                Stat(
                    "52-week range",
                    range52,
                    note = n.fromHighPct?.let { "${pct(it)} from high, ${pct(n.fromLowPct)} from low" } ?: ""
                )
            }
        }
    }
}
