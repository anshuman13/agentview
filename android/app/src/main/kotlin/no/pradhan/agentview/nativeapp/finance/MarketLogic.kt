package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

private const val HUNDRED = 100
private const val HUNDRED_D = 100.0
private const val MICRO = 1e6
private const val DAYS_1M = 30L
private const val DAYS_6M = 182L
private const val DAYS_1Y = 365L
private const val DAYS_2Y = 730L
private const val DAYS_5Y = 1826L
private const val DAYS_10Y = 3652L
private const val MINUTES_PER_HOUR = 60
private const val NYSE_EARLY_CLOSE_MIN = 780
private const val NYSE_OPEN_MIN = 570
private const val NYSE_CLOSE_MIN = 960
private const val EUREX_OPEN_MIN = 540
private const val EUREX_CLOSE_MIN = 1050
private const val WEIGHT_SCALE = 10000
private const val WEIGHT_SCALE_D = 10000.0
private const val QTY_EPSILON = 1e-9
private const val FIX3_SCALE = 3
private const val MAX_EXACT_WHOLE = 1e15

// shared/finance/market.ts: watchlist, quotes and price history the mini keeps in ~/.agentview/finance. Only the view
// logic is mirrored here.
@Serializable
data class WatchEntry(
    val symbol: String,
    val name: String = "",
    val conid: Long? = null,
    val exchange: String = "",
    val secType: String = "",
    val currency: String = "",
    val added: String = "",
    val source: String = "user",
)

@Serializable
data class Quote(
    val symbol: String = "",
    val last: Double? = null,
    val at: Long = 0,
    val dayAbs: Double? = null,
    val dayPct: Double? = null,
    val ytdPct: Double? = null,
    val high52: Double? = null,
    val low52: Double? = null,
    val divYield: Double? = null,
    val hv: Double? = null,
    val iv: Double? = null,
)

@Serializable
data class Bar(val day: String, val close: Double)

@Serializable
data class Earnings(
    val symbol: String = "",
    val nextDate: String? = null,
    val kind: String? = null,
    val summary: String = "",
    val at: String? = null,
    val checkedAt: Long = 0
)

@Serializable
data class OptionSide(
    val bid: Double? = null,
    val ask: Double? = null,
    val iv: Double? = null,
    val delta: Double? = null,
    val theta: Double? = null,
    val breakEven: Double? = null
)

@Serializable
data class OptionSnap(
    val symbol: String = "",
    val expiry: String = "",
    val strike: Double = 0.0,
    val call: OptionSide = OptionSide(),
    val put: OptionSide = OptionSide(),
    val at: Long = 0
)

@Serializable
data class Gauge(val symbol: String = "", val last: Double? = null, val dayAbs: Double? = null, val at: Long = 0)

@Serializable
data class MarketSync(val lastRun: Long = 0, val lastError: SyncError? = null)

@Serializable
data class SectorRow(val name: String, val weight: Double)

@Serializable
data class Sectors(val items: List<SectorRow> = emptyList(), val at: Long = 0)

// GET /api/finance/market: the market data plus 3 months of closes per symbol and whether a sync runs.
@Serializable
data class MarketData(
    val watchlist: List<WatchEntry> = emptyList(),
    val quotes: Map<String, Quote> = emptyMap(),
    val gauges: Map<String, Gauge> = emptyMap(),
    val earnings: Map<String, Earnings> = emptyMap(),
    val options: Map<String, OptionSnap> = emptyMap(),
    val sync: MarketSync = MarketSync(),
    val sectors: Sectors? = null,
    val closes: Map<String, List<Bar>> = emptyMap(),
    val syncing: Boolean = false,
)

// GET /api/finance/stock?symbol=
@Serializable
data class StockPage(
    val entry: WatchEntry,
    val quote: Quote? = null,
    val bars: List<Bar> = emptyList(),
    val earnings: Earnings? = null,
    val options: OptionSnap? = null,
    val watched: Boolean? = null
)

fun parseMarket(body: String): MarketData = protocolJson.decodeFromString(MarketData.serializer(), body)
fun parseStock(body: String): StockPage = protocolJson.decodeFromString(StockPage.serializer(), body)

data class VixSymbol(val symbol: String, val label: String)

val VIX_SYMBOLS =
    listOf(VixSymbol("VIX9D", "9D"), VixSymbol("VIX", "30D"), VixSymbol("VIX3M", "3M"), VixSymbol("VIX6M", "6M"))
val INDEX_SYMBOLS = listOf("SPY", "QQQ")
const val TAX_RATE = 0.22 * 1.72
const val TAX_NOTE = "Estimate: 22% × 1.72 on unrealised gain, ignoring ASK and shielding deduction"
const val STRESS_NOTE = "Stress: short end above 3M"

private fun round2(n: Double) = Math.round(n * HUNDRED) / HUNDRED_D
private fun addDays(day: String, n: Long) = LocalDate.parse(day).plusDays(n).toString()

// Call: strike + mid, put: strike - mid; missing without both bid and ask.
fun breakEven(kind: String, strike: Double, bid: Double?, ask: Double?): Double? {
    if (bid == null || ask == null) return null
    val mid = (bid + ask) / 2
    return Math.round((if (kind == "call") strike + mid else strike - mid) * MICRO) / MICRO
}

val STOCK_RANGES = listOf("1M", "6M", "1Y", "2Y", "5Y", "10Y")
private val STOCK_RANGE_DAYS =
    mapOf("1M" to DAYS_1M, "6M" to DAYS_6M, "1Y" to DAYS_1Y, "2Y" to DAYS_2Y, "5Y" to DAYS_5Y, "10Y" to DAYS_10Y)

// Full-day exchange holidays, as New York and Frankfurt dates.
val NYSE_HOLIDAYS = setOf(
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07",
    "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06",
    "2027-11-25", "2027-12-24",
)
val EUREX_HOLIDAYS = setOf(
    "2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-24", "2026-12-25", "2026-12-31",
    "2027-01-01", "2027-03-26", "2027-03-29", "2027-12-24", "2027-12-31",
)

// Full-day closures of Oslo Børs, Japan Exchange Group and the HKEX securities market, as Oslo, Tokyo and Hong Kong
// dates.
val OSLO_HOLIDAYS = setOf(
    "2026-01-01", "2026-04-02", "2026-04-03", "2026-04-06", "2026-05-01", "2026-05-14", "2026-05-25", "2026-12-24",
    "2026-12-25", "2026-12-31",
    "2027-01-01", "2027-03-25", "2027-03-26", "2027-03-29", "2027-05-06", "2027-05-17", "2027-12-24", "2027-12-31",
)
val JPX_HOLIDAYS = setOf(
    "2026-01-01", "2026-01-02", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29", "2026-05-04",
    "2026-05-05", "2026-05-06",
    "2026-07-20", "2026-08-11", "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12", "2026-11-03", "2026-11-23",
    "2026-12-31",
    "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-22", "2027-04-29", "2027-05-03", "2027-05-04",
    "2027-05-05",
    "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23", "2027-12-31",
)
val HKEX_HOLIDAYS = setOf(
    "2026-01-01", "2026-02-17", "2026-02-18", "2026-02-19", "2026-04-03", "2026-04-06", "2026-04-07", "2026-05-01",
    "2026-05-25", "2026-06-19",
    "2026-07-01", "2026-10-01", "2026-10-19", "2026-12-25",
    "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-26", "2027-03-29", "2027-04-05", "2027-05-13", "2027-06-09",
    "2027-07-01", "2027-09-16",
    "2027-10-01", "2027-10-08", "2027-12-27",
)

// NYSE half days, closing at 13:00 New York time.
val NYSE_EARLY_CLOSES = setOf("2026-11-27", "2026-12-24", "2027-11-26")

// Where a time falls in a market's day: "open", "after hours" after the close on a trading day, else "closed".
private fun sessionState(
    at: Long,
    zone: String,
    holidays: Set<String>,
    open: Int,
    close: Int,
    earlyCloses: Set<String> = emptySet()
): String {
    val t = Instant.ofEpochMilli(at).atZone(ZoneId.of(zone))
    val min = t.hour * MINUTES_PER_HOUR + t.minute
    val day = t.toLocalDate().toString()
    val weekend = t.dayOfWeek == DayOfWeek.SATURDAY || t.dayOfWeek == DayOfWeek.SUNDAY
    if (weekend || day in holidays || min < open) return "closed"
    return if (min < (if (day in earlyCloses) NYSE_EARLY_CLOSE_MIN else close)) "open" else "after hours"
}

private fun sessionOpen(
    at: Long,
    zone: String,
    holidays: Set<String>,
    open: Int,
    close: Int,
    earlyCloses: Set<String> = emptySet()
): Boolean =
    sessionState(at, zone, holidays, open, close, earlyCloses) == "open"

// US regular session, Mon-Fri 9:30-16:00 New York time (13:00 on half days), NYSE holidays closed.
fun usMarketOpen(at: Long): Boolean =
    sessionOpen(at, "America/New_York", NYSE_HOLIDAYS, NYSE_OPEN_MIN, NYSE_CLOSE_MIN, NYSE_EARLY_CLOSES)

// A EUR listing trades its options on Eurex (NVD on IBIS), everything else on a US exchange.
fun optionMarket(currency: String): String = if (currency == "EUR") "eurex" else "us"

// Eurex regular session, Mon-Fri 9:00-17:30 Frankfurt time, Eurex holidays closed.
fun eurexOpen(at: Long): Boolean = sessionOpen(at, "Europe/Berlin", EUREX_HOLIDAYS, EUREX_OPEN_MIN, EUREX_CLOSE_MIN)

// The session a quote's time falls in, by the listing's market, so a price after the close can be marked.
fun quoteSession(at: Long, currency: String): String =
    if (optionMarket(currency) == "eurex") {
        sessionState(at, "Europe/Berlin", EUREX_HOLIDAYS, EUREX_OPEN_MIN, EUREX_CLOSE_MIN)
    } else {
        sessionState(at, "America/New_York", NYSE_HOLIDAYS, NYSE_OPEN_MIN, NYSE_CLOSE_MIN, NYSE_EARLY_CLOSES)
    }

@Serializable
data class QuotesAsOf(val at: Long, val session: String)

// The newest quote time on the watchlist and its listing's session, so intraday prices can be told from the last close.
fun quotesAsOf(market: MarketData): QuotesAsOf? =
    market.watchlist.mapNotNull { e -> market.quotes[e.symbol]?.at?.takeIf { it > 0 }?.let { it to e } }
        .maxByOrNull { it.first }?.let { (at, e) -> QuotesAsOf(at, quoteSession(at, e.currency)) }

fun ivClosedNote(market: String) =
    "IB gives implied volatility only while the ${if (market == "eurex") "Eurex" else "US"} market is open"

// Explains a snapshot with no IV on either side that was taken outside its market's session.
fun ivNote(s: OptionSnap, market: String = "us"): String? {
    val open = if (market == "eurex") eurexOpen(s.at) else usMarketOpen(s.at)
    return if (s.call.iv == null && s.put.iv == null && !open) ivClosedNote(market) else null
}

private fun rangeFrom(range: String, today: String) = addDays(today, -(STOCK_RANGE_DAYS[range] ?: DAYS_1Y))

@Serializable
data class PriceSeries(val points: List<Bar>, val changeAbs: Double?, val changePct: Double?)

// The closes from the range start to today, oldest first, and the change from the first to the last close (percent to 2
// decimals).
fun priceSeries(bars: List<Bar>, range: String, today: String): PriceSeries {
    val from = rangeFrom(range, today)
    val points = bars.filter { it.day >= from && it.day <= today }.sortedBy { it.day }
    if (points.size < 2) return PriceSeries(points, null, null)
    val first = points.first().close
    val last = points.last().close
    val pct = if (first != 0.0) round2((last - first) / first * HUNDRED) else null
    return PriceSeries(points, round2(last - first), pct)
}

// The stored closes plus the quote as a last point when it is from a trading day after the newest close, by the
// listing's market.
fun chartCloses(rows: List<Bar>, quote: Quote?, currency: String): List<Bar> {
    val last = quote?.last ?: return rows
    if (quote.at <= 0 || quoteSession(quote.at, currency) == "closed") return rows
    val zone = if (optionMarket(currency) == "eurex") "Europe/Berlin" else "America/New_York"
    val day = Instant.ofEpochMilli(quote.at).atZone(ZoneId.of(zone)).toLocalDate().toString()
    return if (rows.any { it.day >= day }) rows else rows + Bar(day, last)
}

@Serializable
data class TradeMarker(
    val day: String,
    val kind: String,
    val quantity: Double,
    val price: Double,
    val accountId: String
)

// My buys and sells of the symbol inside the range, oldest first; quantity is always positive.
fun tradeMarkers(txns: List<Txn>, symbol: String, range: String, today: String): List<TradeMarker> {
    val from = rangeFrom(range, today)
    return txns.filter {
        (it.type == "buy" || it.type == "sell") && it.symbol == symbol && it.date >= from && it.date <= today
    }
        .sortedBy { it.date }
        .map { TradeMarker(it.date, it.type, Math.abs(it.quantity), it.price, it.accountId) }
}

@Serializable
data class Position(val quantity: Double, val valueNok: Double?, val gainNok: Double?, val gainPct: Double?)

@Serializable
data class KeyNumbers(
    val last: Double? = null,
    val at: Long? = null,
    val dayAbs: Double? = null,
    val dayPct: Double? = null,
    val ytdPct: Double? = null,
    val high52: Double? = null,
    val low52: Double? = null,
    val fromHighPct: Double? = null,
    val fromLowPct: Double? = null,
    val divYield: Double? = null,
    val hv: Double? = null,
    val iv: Double? = null,
    val ivFromOptions: Boolean = false,
    val position: Position? = null,
)

private fun sumOrNull(xs: List<Double?>): Double? = if (xs.any { it == null }) {
    null
} else {
    xs.fold(
        0.0
    ) { a, b -> a + b!! }
}
private fun distance(last: Double?, ref: Double?) = if (last == null || ref == null || ref == 0.0) {
    null
} else {
    round2(
        (last - ref) / ref * HUNDRED
    )
}

// The stock page's numbers: the quote with the distance from the 52-week high and low in percent,
// and my position summed over every account holding the symbol (null when not held). Without a quote IV
// (IB gives none for some listings, such as NVD) it is the mean of the stored options snapshot's call and put IV.
fun keyNumbers(symbol: String, q: Quote?, rows: List<HoldingRow>, options: OptionSnap? = null): KeyNumbers {
    val held = rows.filter { it.symbol == symbol }
    val valueNok = sumOrNull(held.map { it.valueNok })
    val gainNok = sumOrNull(held.map { it.gainNok })
    val costNok = sumOrNull(held.map { it.costNok })
    val sideIvs = if (options?.symbol == symbol) listOfNotNull(options.call.iv, options.put.iv) else emptyList()
    val ivFromOptions = q?.iv == null && sideIvs.isNotEmpty()
    return KeyNumbers(
        q?.last, q?.at, q?.dayAbs, q?.dayPct, q?.ytdPct, q?.high52, q?.low52,
        distance(
            q?.last,
            q?.high52
        ),
        distance(q?.last, q?.low52),
        q?.divYield, q?.hv, if (ivFromOptions) round2(sideIvs.sum() / sideIvs.size) else q?.iv, ivFromOptions,
        if (held.isEmpty()) {
            null
        } else {
            Position(
                held.fold(0.0) { a, r -> a + r.quantity },
                valueNok,
                gainNok,
                if (gainNok == null || costNok == null || costNok == 0.0) {
                    null
                } else {
                    round2(
                        gainNok / Math.abs(costNok) * HUNDRED
                    )
                },
            )
        },
    )
}

val WATCH_SORTS = listOf("symbol", "price", "day", "ytd", "fromHigh")

@Serializable
data class WatchRow(
    val symbol: String,
    val name: String,
    val source: String,
    val last: Double?,
    val dayAbs: Double?,
    val dayPct: Double?,
    val ytdPct: Double?,
    val fromHighPct: Double?,
)

private fun watchKey(sort: String, r: WatchRow): Double? = when (sort) {
    "price" -> r.last
    "day" -> r.dayPct
    "ytd" -> r.ytdPct
    else -> r.fromHighPct
}

// The watchlist rows with their quote numbers; symbol sorts A-Z, the number sorts go highest first with missing numbers
// last.
fun watchRows(market: MarketData, sort: String): List<WatchRow> {
    val rows = market.watchlist.map { e ->
        val q = market.quotes[e.symbol]
        WatchRow(e.symbol, e.name, e.source, q?.last, q?.dayAbs, q?.dayPct, q?.ytdPct, distance(q?.last, q?.high52))
    }
    if (sort == "symbol") return rows.sortedBy { it.symbol }
    return rows.sortedWith { a, b ->
        val x = watchKey(sort, a)
        val y = watchKey(sort, b)
        when {
            x == null && y == null -> a.symbol.compareTo(b.symbol)
            x == null -> 1
            y == null -> -1
            else -> y.compareTo(x).takeIf { it != 0 } ?: a.symbol.compareTo(b.symbol)
        }
    }
}

const val SPARK_DAYS = 91L

@Serializable
data class Sparkline(val closes: List<Double>, val up: Boolean?)

// The last 3 months of closes, oldest first; up compares the last close with the first (null under 2 closes).
fun sparkline(bars: List<Bar>, today: String): Sparkline {
    val from = addDays(today, -SPARK_DAYS)
    val closes = bars.filter { it.day >= from && it.day <= today }.sortedBy { it.day }.map { it.close }
    return Sparkline(closes, if (closes.size < 2) null else closes.last() >= closes.first())
}

@Serializable
data class Line(val key: String, val points: List<Bar>)

private val SERIES_DAYS = mapOf("1M" to DAYS_1M, "1Y" to DAYS_1Y, "All" to 0L)
private fun seriesFrom(range: String, today: String): String? = (SERIES_DAYS[range] ?: 0L).let {
    if (it > 0) {
        addDays(
            today,
            -it
        )
    } else {
        null
    }
}

// Each series inside the range, indexed to 100 on a common start day (the latest first day among the series, each one's
// value on or before it as base) and rounded to 2 decimals. Empty series stay empty and do not move the start.
fun rebased(series: List<Line>, range: String, today: String): List<Line> {
    val from = seriesFrom(range, today) ?: ""
    val sorted = series.map { s -> Line(s.key, s.points.filter { it.day <= today }.sortedBy { it.day }) }
    val firsts = sorted.mapNotNull { s -> s.points.firstOrNull { it.day >= from }?.day }
    if (firsts.isEmpty()) return sorted.map { Line(it.key, emptyList()) }
    val start = firsts.max()
    return sorted.map { (key, points) ->
        val base = points.lastOrNull { it.day <= start }?.close
        if (base == null || base == 0.0) {
            Line(key, emptyList())
        } else {
            Line(
                key,
                listOf(Bar(start, HUNDRED_D)) +
                    points.filter { it.day > start }.map { Bar(it.day, round2(it.close / base * HUNDRED)) }
            )
        }
    }
}

@Serializable
data class PortfolioLine(val source: String, val points: List<Bar>)

// The portfolio line for rebased: IB's time-weighted return (1 + twr, value-weighted over accounts on the same day)
// when twr
// points reach back to the range start and up to the last snapshot day, else the summed NOK value series.
fun portfolioLine(snapshots: List<Snapshot>, values: List<SeriesPoint>, range: String, today: String): PortfolioLine {
    val from = seriesFrom(range, today) ?: values.firstOrNull()?.day ?: ""
    val byDay = linkedMapOf<String, Pair<Double, Double>>()
    for (s in snapshots) {
        val twr = s.twr ?: continue
        if (s.day > today) continue
        val (w, v) = byDay[s.day] ?: (0.0 to 0.0)
        byDay[s.day] = (w + s.valueNok) to (v + (1 + twr) * s.valueNok)
    }
    val twr = byDay.filter { it.value.first > 0 }.map { (day, d) -> Bar(day, d.second / d.first) }.sortedBy { it.day }
    val lastValue = values.lastOrNull()?.day
    if (twr.size >= 2 && twr.first().day <= from && lastValue != null && twr.last().day >= lastValue) {
        return PortfolioLine(
            "twr",
            twr
        )
    }
    return PortfolioLine("value", values.map { Bar(it.day, it.valueNok) })
}

@Serializable
data class Drawdown(val currentPct: Double?, val maxPct: Double?, val peakDay: String?, val troughDay: String?)

// The current drop from the series' peak and the largest peak-to-trough drop, as percent at most 0 (2 decimals); null
// under 2 points.
fun drawdown(series: List<SeriesPoint>): Drawdown {
    if (series.size < 2) return Drawdown(null, null, null, null)
    var peak = series.first()
    var maxPct = 0.0
    var peakDay: String? = null
    var troughDay: String? = null
    var current = 0.0
    for (p in series) {
        if (p.valueNok > peak.valueNok) peak = p
        current = if (peak.valueNok > 0) (p.valueNok - peak.valueNok) / peak.valueNok * HUNDRED else 0.0
        if (current < maxPct) {
            maxPct = current
            peakDay = peak.day
            troughDay = p.day
        }
    }
    // + 0.0 turns -0.0 into 0.0, like `|| 0` in JS.
    return Drawdown(round2(current) + 0.0, round2(maxPct) + 0.0, peakDay, troughDay)
}

// Holdings named by their watchlist entry (matched by conid, else symbol), since IB positions carry raw names like "NVD
// @IBIS"; unmatched keep theirs.
fun namedHoldings(data: FinanceData, watchlist: List<WatchEntry>): FinanceData {
    val byConid = watchlist.filter { it.conid != null && it.name.isNotEmpty() }.associate { it.conid to it.name }
    val bySymbol = watchlist.filter { it.name.isNotEmpty() }.associate { it.symbol to it.name }
    return data.copy(
        holdings = data.holdings.map { h ->
            (
                h.conid?.let {
                    byConid[it]
                } ?: bySymbol[h.symbol]
                )?.let { h.copy(name = it) } ?: h
        }
    )
}

@Serializable
data class GainBar(val symbol: String, val name: String, val gainNok: Double)

// NOK gain per instrument summed over accounts, highest first (ties by symbol); holdings without a known gain are left
// out.
fun gainBars(data: FinanceData): List<GainBar> {
    val bars = linkedMapOf<String, GainBar>()
    for (r in holdingRows(data)) {
        val gain = r.gainNok ?: continue
        val b = bars[r.symbol]
        bars[r.symbol] = GainBar(r.symbol, b?.name?.ifEmpty { null } ?: r.name, (b?.gainNok ?: 0.0) + gain)
    }
    return bars.values.map {
        it.copy(
            gainNok = round2(it.gainNok)
        )
    }.sortedWith(compareByDescending<GainBar> { it.gainNok }.thenBy { it.symbol })
}

// Current holdings' NOK value split by IB's sector weights (Cash included), largest first; one "Unknown" share without
// them.
fun sectorShares(data: FinanceData, market: MarketData): List<Share> {
    val total = summary(data).totalNok
    val items = market.sectors?.items ?: emptyList()
    val sum = items.fold(0.0) { s, i -> s + i.weight }
    if (total == 0.0) return emptyList()
    if (sum == 0.0) return listOf(Share("Unknown", "Unknown", round2(total), 1.0))
    return items.map {
        Share(
            it.name,
            it.name,
            round2(total * it.weight / sum),
            Math.round(it.weight / sum * WEIGHT_SCALE) / WEIGHT_SCALE_D
        )
    }
        .sortedWith(compareByDescending<Share> { it.valueNok }.thenBy { it.key })
}

@Serializable
data class RealisedRow(val symbol: String, val name: String, val gainNok: Double)

@Serializable
data class Realised(val totalNok: Double, val rows: List<RealisedRow>, val skipped: Int)

// Gain on sells against the running average NOK cost per account and symbol (fees count as cost), oldest trade first.
// Sells without a NOK amount or without earlier buys are skipped and counted; rows are per symbol, highest gain first.
fun realisedGain(txns: List<Txn>): Realised {
    val pos = mutableMapOf<String, Pair<Double, Double>>()
    val gains = linkedMapOf<String, RealisedRow>()
    var skipped = 0
    val trades = txns.filter { it.type == "buy" || it.type == "sell" }.sortedWith(
        compareBy<Txn> { it.date }.thenBy { if (it.type == "buy") 0 else 1 }
    )
    for (t in trades) {
        val key = "${t.accountId}\u0000${t.symbol}"
        val (pQty, pCost) = pos[key] ?: (0.0 to 0.0)
        val qty = Math.abs(t.quantity)
        val rate = if (t.amountNok != null && t.amount != 0.0) t.amountNok / t.amount else null
        val feeNok = if (rate == null) 0.0 else t.fee * Math.abs(rate)
        if (t.type == "buy") {
            if (t.amountNok == null) {
                pos.remove(
                    key
                )
            } else {
                pos[key] = (pQty + qty) to (pCost + Math.abs(t.amountNok) + feeNok)
            }
            continue
        }
        if (t.amountNok == null || pQty <= 0 || qty > pQty + QTY_EPSILON) {
            skipped++
            pos[key] = maxOf(0.0, pQty - qty) to (if (pQty > qty) pCost * (1 - qty / pQty) else 0.0)
            continue
        }
        val costOut = pCost / pQty * qty
        pos[key] = (pQty - qty) to (pCost - costOut)
        val g = gains[t.symbol]
        gains[t.symbol] = RealisedRow(
            t.symbol,
            g?.name?.ifEmpty {
                null
            } ?: t.name,
            (g?.gainNok ?: 0.0) + Math.abs(t.amountNok) - feeNok - costOut
        )
    }
    val rows = gains.values.map {
        it.copy(
            gainNok = round2(it.gainNok)
        )
    }.sortedWith(compareByDescending<RealisedRow> { it.gainNok }.thenBy { it.symbol })
    return Realised(round2(rows.fold(0.0) { s, r -> s + r.gainNok }), rows, skipped)
}

@Serializable
data class TaxEstimate(
    val gainsNok: Double,
    val lossesNok: Double,
    val netNok: Double,
    val taxNok: Double,
    val note: String
)

// Tax on the net unrealised gain of the holding rows (gains minus losses, at least 0) at TAX_RATE; rows without a gain
// are ignored.
fun taxEstimate(gains: List<Double?>): TaxEstimate {
    val known = gains.filterNotNull()
    val gainsNok = round2(known.filter { it > 0 }.fold(0.0) { s, g -> s + g })
    val lossesNok = round2(known.filter { it < 0 }.fold(0.0) { s, g -> s + g })
    val netNok = maxOf(0.0, round2(gainsNok + lossesNok))
    return TaxEstimate(gainsNok, lossesNok, netNok, round2(netNok * TAX_RATE), TAX_NOTE)
}

@Serializable
data class VixPoint(val symbol: String, val label: String, val last: Double?, val prev: Double?, val dayAbs: Double?)

@Serializable
data class VixTerm(val points: List<VixPoint>, val stress: Boolean, val at: Long?)

// The VIX curve short end first: today's level (the gauge, else the latest close) and the previous close
// (level minus the day change, else the close before). Stress when VIX9D or VIX is above VIX3M.
fun vixTerm(gauges: Map<String, Gauge>, history: Map<String, List<Bar>>): VixTerm {
    val points = VIX_SYMBOLS.map { (symbol, label) ->
        val g = gauges[symbol]
        val closes = (history[symbol] ?: emptyList()).sortedBy { it.day }
        val gaugeLast = g?.last
        var last = gaugeLast
        var prev: Double? = null
        if (gaugeLast != null) {
            prev = g.dayAbs?.let { round2(gaugeLast - it) }
        } else if (closes.isNotEmpty()) {
            last = closes.last().close
            prev = if (closes.size > 1) closes[closes.size - 2].close else null
        }
        VixPoint(symbol, label, last, prev, if (last != null && prev != null) round2(last - prev) else null)
    }
    fun level(s: String) = points.firstOrNull { it.symbol == s }?.last
    val m3 = level("VIX3M")
    val stress = m3 != null && listOf("VIX9D", "VIX").any { (level(it) ?: Double.NEGATIVE_INFINITY) > m3 }
    return VixTerm(points, stress, VIX_SYMBOLS.mapNotNull { gauges[it.symbol]?.at }.maxOrNull())
}

// Number.toFixed(2): the exact binary value rounded half away from zero.
internal fun fix2(n: Double) = BigDecimal(n).setScale(2, RoundingMode.HALF_UP).toPlainString()
internal fun signed(n: Double) = (if (n >= 0) "+" else "") + fix2(n)
private fun fix3(n: Double) = BigDecimal(n).setScale(FIX3_SCALE, RoundingMode.HALF_UP).toPlainString()
private val ISO_MINUTE = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm").withZone(ZoneOffset.UTC)
private fun price(n: Double?) = n?.let { fix2(it) } ?: "n/a"

// The stored options snapshot in one line, the same text as web's optionsLine.
fun optionsLine(o: OptionSnap, market: String): String {
    fun side(s: OptionSide) = listOf(
        "bid ${price(s.bid)}",
        "ask ${price(s.ask)}",
        "IV ${s.iv?.let { "${fix2(it)}%" } ?: "n/a"}",
        "delta ${s.delta?.let { fix3(it) } ?: "n/a"}",
        "theta ${s.theta?.let { fix3(it) } ?: "n/a"}",
        "break-even ${price(s.breakEven)}",
    ).joinToString(", ")
    val note = ivNote(o, market)
    return "Options as of ${ISO_MINUTE.format(Instant.ofEpochMilli(o.at))}Z, expiry ${o.expiry}, " +
        "strike ${fix2(o.strike)}: call ${side(o.call)}; put ${side(o.put)}." +
        (note?.let { " $it." } ?: "")
}
private fun whole(n: Double): String = if (n == Math.floor(n) && Math.abs(n) < MAX_EXACT_WHOLE) {
    n.toLong().toString()
} else {
    round2(
        n
    ).let { r -> if (r == Math.floor(r)) r.toLong().toString() else r.toString() }
}

// The Ask Claude prompt for a stock page, the same text as web's stockAsk; hidden leaves out the position and trades.
fun stockAsk(
    symbol: String,
    name: String,
    k: KeyNumbers,
    txns: List<Txn>,
    earnings: Earnings?,
    options: OptionSnap? = null,
    currency: String = "",
    hidden: Boolean = false
): String {
    val title = if (name.isNotEmpty()) "$symbol ($name)" else symbol
    val nums = mutableListOf<String>()
    k.last?.let {
        val day = if (k.dayAbs != null && k.dayPct != null) " (day ${signed(k.dayAbs)}, ${signed(k.dayPct)}%)" else ""
        nums += "last ${fix2(it)}$day"
    }
    k.ytdPct?.let { nums += "YTD ${signed(it)}%" }
    k.high52?.let { nums += "52-week high ${fix2(it)}" + (k.fromHighPct?.let { p -> " (${signed(p)}%)" } ?: "") }
    k.low52?.let { nums += "52-week low ${fix2(it)}" + (k.fromLowPct?.let { p -> " (${signed(p)}%)" } ?: "") }
    k.divYield?.let { nums += "dividend yield ${fix2(it)}%" }
    k.hv?.let { nums += "historical volatility ${fix2(it)}%" }
    k.iv?.let { nums += "implied volatility ${fix2(it)}%" + if (k.ivFromOptions) " (from options)" else "" }
    val lines =
        mutableListOf(
            "Tell me about $title.",
            if (nums.isNotEmpty()) "Numbers: ${nums.joinToString(", ")}." else "No quote yet."
        )
    val p = k.position
    if (!hidden && p != null) {
        val parts = mutableListOf("${whole(p.quantity)} shares")
        p.valueNok?.let { parts += "value ${fix2(it)} NOK" }
        p.gainNok?.let { parts += "gain ${signed(it)} NOK" + (p.gainPct?.let { g -> " (${signed(g)}%)" } ?: "") }
        lines += "My position: ${parts.joinToString(", ")}."
    } else if (!hidden) lines += "I do not hold it."
    val trades = if (hidden) {
        emptyList()
    } else {
        txns.filter {
            (it.type == "buy" || it.type == "sell") && it.symbol == symbol
        }.sortedBy { it.date }
    }
    if (trades.isNotEmpty()) {
        val list = trades.joinToString("; ") {
            "${it.date} ${it.type} ${whole(Math.abs(it.quantity))} at ${fix2(it.price)} ${it.currency}"
        }
        lines += "My trades: $list."
    }
    if (earnings != null && (!earnings.nextDate.isNullOrEmpty() || earnings.summary.isNotEmpty())) {
        val e = mutableListOf<String>()
        if (!earnings.nextDate.isNullOrEmpty()) e += "next report ${earnings.nextDate}"
        if (earnings.summary.isNotEmpty()) {
            val at = if (!earnings.at.isNullOrEmpty()) " ${earnings.at}" else ""
            e += "latest ${earnings.kind ?: "insight"}$at: ${earnings.summary}"
        }
        val text = "Earnings: ${e.joinToString("; ")}"
        lines += if (text.last() in ".!?") text else "$text."
    } else {
        lines += "No earnings insight."
    }
    if (options != null) lines += optionsLine(options, optionMarket(currency))
    lines += "What matters for this stock now, and what should I watch?"
    return lines.joinToString("\n")
}
