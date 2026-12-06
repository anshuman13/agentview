package no.pradhan.agentview.nativeapp.finance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ChartMarker
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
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

private const val QTY_DECIMALS = 4
private const val SYNC_POLL_MS = 5000L
private const val LABEL_WEIGHT = 1.4f

// One symbol's page (web/src/finance/Stock.tsx): price chart with my trades, key numbers, earnings, options and Ask
// Claude.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun num(n: Double): String = NumberFormat.getNumberInstance(NB).apply {
    minimumFractionDigits = 2
    maximumFractionDigits = 2
}.format(n)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private fun pct(n: Double?) = if (n == null) "-" else "${sign(n)}%"
private fun plainPct(n: Double?) = if (n == null) "-" else "${num(n)}%"
private fun nok(n: Double) = "${NumberFormat.getIntegerInstance(NB).format(Math.round(n))} NOK"
private fun qty(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = QTY_DECIMALS }.format(n)
private val LONG_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun longDay(day: String) = runCatching { LocalDate.parse(day).format(LONG_DAY) }.getOrDefault(day)
internal fun tradeGapNote(
    day: String
) = "Trades before ${longDay(day)} are not in the IB sync. Upload an IB activity statement to add them"
private fun asOf(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("EEE d MMM HH:mm", Locale.ENGLISH))
private fun time(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

@Composable
fun StockScreen(
    hub: Hub,
    symbol: String,
    data: FinanceData,
    mine: Boolean,
    onBack: () -> Unit,
    onWatched: () -> Unit = {
    }
) {
    BackHandler(onBack = onBack)
    val (load, reload) = rememberLoad("stock", symbol) {
        hub.finance.stock(symbol)
    }
    var range by rememberSaveable { mutableStateOf("1Y") }
    val log by hub.priceScale.log.collectAsStateWithLifecycle()
    val stock = load.data
    var watching by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val watch = {
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
        } else if (stock != null && !watching) {
            watching = true
            scope.launch {
                hub.notify(addToWatchlist(hub, stock.entry))
                watching = false
                reload()
                onWatched()
            }
        }
    }
    // A fresh watchlist symbol has no bars until its backfill is done.
    LaunchedEffect(stock) {
        if (stock != null && stock.bars.isEmpty()) {
            delay(SYNC_POLL_MS)
            reload()
        }
    }
    val rows = remember(data, mine) { if (mine) holdingRows(data) else emptyList() }
    val txns = if (mine) data.txns else emptyList()
    Column(Modifier.fillMaxSize()) {
        PageHeader(
            symbol,
            onBack,
            subtitle = stock?.entry?.name?.takeIf {
                it.isNotEmpty() && it != symbol
            }?.let { name -> { SlotText(name, maxLines = 1) } },
        ) {
            if (stock != null && !hub.readOnly) {
                IconBtn("sparkle", "Ask Claude", {
                    hub.askCodex(
                        stockAsk(
                            symbol,
                            stock.entry.name,
                            keyNumbers(symbol, stock.quote, rows, stock.options),
                            txns,
                            stock.earnings,
                            stock.options,
                            stock.entry.currency,
                            !mine
                        ),
                        "personal"
                    )
                })
            }
            if (stock?.watched == false) {
                Button(if (watching) "Adding…" else "Add to watchlist", {
                    watch()
                }, size = ButtonSize.Sm, icon = "add", enabled = stock.entry.conid != null && !watching)
            }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (load.error.isNotEmpty() && stock == null) {
                    item {
                        Button("Retry", reload, Modifier.padding(horizontal = Tokens.listPad), size = ButtonSize.Sm)
                    }
                }
                if (stock == null) { if (load.error.isEmpty()) item { Loading("Loading $symbol…") } } else {
                    val today = localDay(System.currentTimeMillis())
                    item(
                        key = "price"
                    ) { PriceBlock(symbol, stock, data, mine, range, log, today, { range = it }, hub.priceScale::set) }
                    item(
                        key = "keys"
                    ) { KeyBlock(keyNumbers(symbol, stock.quote, rows, stock.options), stock.entry.currency) }
                    item(key = "earnings") { EarningsBlock(stock.earnings) }
                    item(
                        key = "options:$symbol"
                    ) { OptionsBlock(hub, symbol, stock.options, optionMarket(stock.entry.currency)) }
                }
            }
        }
    }
}

@Composable
private fun PriceBlock(
    symbol: String,
    stock: StockPage,
    data: FinanceData,
    mine: Boolean,
    range: String,
    log: Boolean,
    today: String,
    onRange: (String) -> Unit,
    onLog: (Boolean) -> Unit
) {
    val cur = if (stock.entry.currency.isNotEmpty()) " ${stock.entry.currency}" else ""
    val series = remember(stock.bars, stock.quote, range, today) {
        priceSeries(chartCloses(stock.bars, stock.quote, stock.entry.currency), range, today)
    }
    val markers = remember(data.txns, mine, symbol, range, today) {
        if (!mine) {
            emptyList()
        } else {
            tradeMarkers(data.txns, symbol, range, today).map { m ->
                ChartMarker(
                    m.day,
                    m.kind,
                    "${if (m.kind == "buy") "Buy" else "Sell"} ${qty(
                        m.quantity
                    )} at ${num(m.price)}$cur, ${longDay(m.day)}"
                )
            }
        }
    }
    Column {
        SectionHeader("Price")
        PriceControls(range, log, onRange, onLog)
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                series.changeAbs?.let { c ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(
                            "${sign(c)}$cur${series.changePct?.let { " ${pct(it)}" } ?: ""}",
                            style = Type.callout.merge(tnum),
                            color = tone(c)
                        )
                        if (markers.isNotEmpty()) Text("▲ buy ▼ sell", style = Type.caption, color = av.fgMuted)
                    }
                }
                if (stock.bars.isEmpty()) {
                    Loading("Loading 2 years of prices…")
                } else {
                    LineChart(
                        listOf(
                            ChartSeries(
                                symbol,
                                color = chartColor(0),
                                points = scalePoints(range, series.points).map {
                                    ChartPoint(it.day, it.close)
                                }
                            )
                        ),
                        ::num,
                        "$symbol closes, $range${if (log) ", log scale" else ""}",
                        markers,
                        log = log,
                    )
                }
                if (mine) {
                    tradeGap(
                        data,
                        symbol
                    )?.let { Text(tradeGapNote(it), style = Type.caption, color = av.fgMuted) }
                }
            }
        }
    }
}

private val WEEKLY_RANGES = setOf("5Y", "10Y")

// Weekly points on the ranges over 2Y, so the chart stays under about 550 points.
internal fun scalePoints(range: String, bars: List<Bar>) = if (range in WEEKLY_RANGES) weeklyPoints(bars) else bars

// The six range chips and the Linear / Log toggle above a price chart (web's usePriceScale controls).
@Composable
internal fun PriceControls(range: String, log: Boolean, onRange: (String) -> Unit, onLog: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(
            rememberScrollState()
        ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
        verticalAlignment = Alignment.CenterVertically
    ) {
        STOCK_RANGES.forEach { r -> Chip(r, { onRange(r) }, on = r == range) }
        Spacer(Modifier.width(Tokens.sp3))
        Chip("Linear", { onLog(false) }, on = !log)
        Chip("Log", { onLog(true) }, on = log)
    }
}

@Composable
private fun StatRow(content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6), content = content)
}

@Composable
private fun KeyBlock(k: KeyNumbers, currency: String) {
    val cur = if (currency.isNotEmpty()) " $currency" else ""
    val range52 = if (k.high52 != null && k.low52 != null) "${num(k.low52)} - ${num(k.high52)}" else "-"
    Column {
        SectionHeader("Key numbers")
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp5)) {
                StatRow {
                    Stat(
                        "Last",
                        k.last?.let {
                            "${num(it)}$cur"
                        } ?: "-",
                        Modifier.weight(1f),
                        note = k.at?.let {
                            time(it) + if (quoteSession(it, currency) == "after hours") ", after hours" else ""
                        } ?: ""
                    )
                    Stat(
                        "Day",
                        k.dayAbs?.let(::sign) ?: "-",
                        Modifier.weight(1f),
                        tone(k.dayAbs),
                        k.dayPct?.let { pct(it) } ?: ""
                    )
                }
                StatRow {
                    Stat("YTD", pct(k.ytdPct), Modifier.weight(1f), tone(k.ytdPct))
                    Stat("Dividend yield", plainPct(k.divYield), Modifier.weight(1f))
                }
                Stat(
                    "52-week range",
                    range52,
                    note = k.fromHighPct?.let {
                        "${pct(it)} from high, ${pct(k.fromLowPct)} from low"
                    } ?: ""
                )
                Stat(
                    "Volatility",
                    "${plainPct(k.hv)} / ${plainPct(k.iv)}",
                    note = if (k.ivFromOptions) {
                        "Historical 30 days / implied from options"
                    } else {
                        "Historical 30 days / implied"
                    }
                )
                k.position?.let { p ->
                    val gain = p.gainNok?.let { g ->
                        "${if (g > 0) "+" else ""}${nok(
                            g
                        )}${p.gainPct?.let { " (${pct(it)})" } ?: ""}"
                    }
                    Stat(
                        "My position",
                        p.valueNok?.let(::nok) ?: qty(p.quantity),
                        note = listOfNotNull("${qty(p.quantity)} shares", gain).joinToString(", ")
                    )
                }
            }
        }
    }
}

@Composable
private fun EarningsBlock(e: Earnings?) {
    Column {
        SectionHeader("Earnings")
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                e?.nextDate?.takeIf { it.isNotEmpty() }?.let { Stat("Next date", longDay(it)) }
                if (e != null && e.summary.isNotEmpty()) {
                    val kind = when (e.kind) { "recap" -> "Recap"
                        "preview" -> "Preview"
                        else -> "Insight" }
                    Text(
                        listOfNotNull(
                            kind,
                            e.at?.takeIf {
                                it.isNotEmpty()
                            }?.let(::longDay)
                        ).joinToString(" · "),
                        style = Type.caption,
                        color = av.fgMuted
                    )
                    Text(e.summary, style = Type.body, color = av.fg)
                } else {
                    Text(
                        if (e != null) "IB has no earnings insights for this company" else "No earnings insight",
                        style = Type.caption,
                        color = av.fgMuted
                    )
                }
            }
        }
    }
}

private val OPTION_ROWS: List<Pair<String, (OptionSide) -> String>> = listOf(
    "Bid" to { s -> s.bid?.let(::num) ?: "-" },
    "Ask" to { s -> s.ask?.let(::num) ?: "-" },
    "Implied volatility" to { s -> plainPct(s.iv) },
    "Delta" to { s -> s.delta?.let(::num) ?: "-" },
    "Theta" to { s -> s.theta?.let(::num) ?: "-" },
    "Break-even" to { s -> s.breakEven?.let(::num) ?: "-" },
)

// The ATM call and put near 91 days out, loaded on demand: each refresh is an IB query of up to 2 minutes.
@Composable
private fun OptionsBlock(hub: Hub, symbol: String, cached: OptionSnap?, market: String) {
    var snap by remember { mutableStateOf(cached) }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val refresh = {
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
        } else if (!busy) {
            busy = true
            done = false
            error = ""
            scope.launch {
                hub.finance.options(symbol)
                    .fold({
                        snap = it
                        done = true
                    }, { error = it.message ?: "Options failed" })
                busy = false
            }
        }
    }
    Column {
        SectionHeader("Options", action = {
            Button(if (busy) "Loading…" else "Refresh", {
                refresh()
            }, size = ButtonSize.Sm, icon = if (busy) null else "refresh", enabled = !busy)
        })
        if (error.isNotEmpty()) Hint(error, av.err)
        val s = snap
        if (s == null) {
            Hint(
                when {
                    done -> "No options"
                    busy -> "Loading options from IB"
                    else -> "Refresh loads the ATM call and put about 3 months out"
                }
            )
        } else {
            Group {
                Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                    Text(
                        "Expiry ${longDay(s.expiry)} · strike ${num(s.strike)} · as of ${asOf(s.at)}",
                        style = Type.caption,
                        color = av.fgMuted
                    )
                    ivNote(s, market)?.let { Text(it, style = Type.caption, color = av.fgMuted) }
                    OptionLine("", "Call", "Put", av.fgMuted)
                    OPTION_ROWS.forEach { (label, f) -> OptionLine(label, f(s.call), f(s.put), av.fg) }
                }
            }
        }
    }
}

@Composable
private fun OptionLine(label: String, call: String, put: String, color: androidx.compose.ui.graphics.Color) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(LABEL_WEIGHT), style = Type.subheadline, color = av.fgMuted)
        Text(call, Modifier.weight(1f), style = Type.subheadline.merge(tnum), color = color, textAlign = TextAlign.End)
        Text(put, Modifier.weight(1f), style = Type.subheadline.merge(tnum), color = color, textAlign = TextAlign.End)
    }
}
