package no.pradhan.agentview.nativeapp.finance.markets

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ChartPoint
import io.github.anshuman13.tilework.ChartSeries
import io.github.anshuman13.tilework.Group
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.KeyValueItem
import io.github.anshuman13.tilework.KeyValueList
import io.github.anshuman13.tilework.KeyValueTone
import io.github.anshuman13.tilework.LineChart
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SlotText
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.chartColor
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.FinanceData
import no.pradhan.agentview.nativeapp.finance.finance
import no.pradhan.agentview.nativeapp.finance.instrumentText
import no.pradhan.agentview.nativeapp.finance.kvTone
import no.pradhan.agentview.nativeapp.finance.localDay
import no.pradhan.agentview.nativeapp.finance.tone
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SMALL_PRICE = 10
private const val SMALL_PRICE_DECIMALS = 4
private const val SYNC_POLL_MS = 5000L

// The detail page of an index, FX pair, rate, commodity, future or crypto: price chart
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
    if (page?.status != "ok") TellPage { instrumentText(symbol, page, "1Y", localDay(System.currentTimeMillis())) }
    WhileStarted(page) {
        if (page?.loading == true) {
            delay(SYNC_POLL_MS)
            reload()
        }
    }
    val r = page?.row
    val title = r?.symbol?.takeIf { it.isNotEmpty() } ?: symbol
    val name = r?.name?.takeIf { it.isNotEmpty() } ?: page?.opened?.name
    Column(Modifier.fillMaxSize()) {
        PageHeader(title, onBack = onBack, subtitle = name?.takeIf { it != title }?.let { n -> { SlotText(n) } })
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { HintLine(load.error, error = true) }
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
                        HintLine(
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
    if (tags.isNotEmpty()) item(key = "tags") { HintLine(tags) }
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
    TellPage { instrumentText(page.key, page, range, today) }
    val series = remember(n, range, today) { priceSeries(n.bars, range, today) }
    val value = valueText(page)
    Column {
        SectionHeader("Price")
        PriceControls(range, log, { range = it }, hub.priceScale::set)
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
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
                        Text("No closes stored yet", style = Type.caption, color = palette.fgMuted)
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
                n.historyFrom?.let {
                    Text(
                        "History from ${longDay(it)}",
                        style = Type.caption,
                        color = palette.fgMuted
                    )
                }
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
        KeyValueList(
            listOf(
                KeyValueItem(
                    "Last",
                    listOfNotNull(
                        n.last?.let(value) ?: "-",
                        n.at?.let { time(it) + if (r?.stale == true && r.day != null) ", quote from ${r.day}" else "" }
                    ).joinToString(" · ")
                ),
                KeyValueItem("Day", pct(c.day) + (n.dayAbs?.let { " (${sign(it)})" } ?: ""), kvTone(c.day)),
                KeyValueItem("1M", pct(c.m1), kvTone(c.m1)),
                KeyValueItem("YTD", pct(c.ytd), kvTone(c.ytd)),
                KeyValueItem("1Y", pct(c.y1), kvTone(c.y1)),
                KeyValueItem("5Y", pct(c.y5), kvTone(c.y5)),
                KeyValueItem("10Y", pct(c.y10), kvTone(c.y10)),
                KeyValueItem("52-week range", range52),
            ) + listOfNotNull(
                n.fromHighPct?.let {
                    KeyValueItem("From high / low", "${pct(it)} / ${pct(n.fromLowPct)}", KeyValueTone.Muted)
                }
            )
        )
    }
}
