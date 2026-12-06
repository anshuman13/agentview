package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private const val PCT_SCALE = 10000
private const val HUNDRED_D = 100.0
private const val HUNDRED = 100
private const val REF_GRACE_DAYS = 7L
private const val DAYS_1M = 30L
private const val DAYS_1Y = 365L
private const val DAYS_5Y = 1826L
private const val DAYS_10Y = 3652L
private const val YEAR_CHARS = 4
private const val META_SCALE = 4
private const val META_REGION = 3
private const val HEAT_MAX_STEP = 3
private const val MICRO = 1e6
private const val HEAT_FLAT_PCT = 0.25

// shared/finance/world.ts: the view logic of the Markets page, tested on shared/fixtures/world.json.
@Serializable
data class ChangeQuote(val last: Double? = null, val dayPct: Double? = null, val day: String? = null)

@Serializable
data class Changes(
    val day: Double? = null,
    val m1: Double? = null,
    val ytd: Double? = null,
    val y1: Double? = null,
    val y5: Double? = null,
    val y10: Double? = null
)

private fun plusDays(day: String, n: Long) = LocalDate.parse(day).plusDays(n).toString()
private fun pct(
    last: Double,
    ref: Double?
) = if (ref == null || ref == 0.0) null else Math.round((last - ref) / ref * PCT_SCALE) / HUNDRED_D

// Day, 1M, YTD, 1Y, 5Y and 10Y change in percent, counted back from the newest price day; null before the first stored
// day.
fun changes(bars: List<Bar>, quote: ChangeQuote?, today: String): Changes {
    val rows = bars.filter { it.day <= today }.sortedBy { it.day }
    val top = rows.lastOrNull()
    val qDay = quote?.day
    val fresh = quote?.last != null && qDay != null && qDay <= today && (top == null || qDay >= top.day)
    val series = if (fresh) rows.filter { it.day < qDay!! } + Bar(qDay!!, quote!!.last!!) else rows
    if (series.isEmpty()) return Changes(day = quote?.dayPct)
    val end = series.last()
    val before = series.dropLast(1)
    fun ref(target: String): Double? =
        before.lastOrNull { it.day <= target }?.close
            ?: before.firstOrNull()?.takeIf { it.day <= plusDays(target, REF_GRACE_DAYS) }?.close
    fun back(days: Long) = pct(end.close, ref(plusDays(end.day, -days)))
    return Changes(
        day = if (fresh && quote?.dayPct != null) quote.dayPct else pct(end.close, before.lastOrNull()?.close),
        m1 = back(DAYS_1M),
        ytd = pct(end.close, ref("${end.day.take(YEAR_CHARS).toInt() - 1}-12-31")),
        y1 = back(DAYS_1Y),
        y5 = back(DAYS_5Y),
        y10 = back(DAYS_10Y),
    )
}

private fun weekOf(day: String) = LocalDate.parse(day).let { it.minusDays((it.dayOfWeek.value - 1).toLong()) }

// The last close of each week (Monday to Sunday), oldest first.
fun weeklyPoints(bars: List<Bar>): List<Bar> {
    val rows = bars.sortedBy { it.day }
    return rows.filterIndexed { i, b -> i == rows.size - 1 || weekOf(rows[i + 1].day) != weekOf(b.day) }
}

@Serializable
data class WorldRow(
    val key: String,
    val name: String = "",
    val symbol: String = "",
    val kind: String = "",
    val country: String = "",
    val currency: String = "",
    val status: String = "pending",
    val reason: String? = null,
    val via: String? = null,
    val label: String? = null,
    val last: Double? = null,
    val dayAbs: Double? = null,
    val changes: Changes = Changes(),
    val day: String? = null,
    val stale: Boolean = false,
    val at: Long? = null,
    val spark: Sparkline = Sparkline(emptyList(), null),
    val cap: Double? = null,
)

@Serializable
data class WorldSection(
    val rows: List<WorldRow> = emptyList(),
    val asOf: Long? = null,
    val error: String? = null,
    val name: String? = null,
    val sharesAsOf: String? = null,
    val notSized: Int = 0
)

@Serializable
data class WorldView(
    val macro: WorldSection = WorldSection(),
    val regions: List<WorldSection> = emptyList(),
    val companies: WorldSection = WorldSection(),
    val sectors: WorldSection = WorldSection(),
    val syncing: Boolean = false
)

fun parseWorld(body: String): WorldView = no.pradhan.agentview.nativeapp.net.protocolJson.decodeFromString(
    WorldView.serializer(),
    body
)

data class WorldMeta(val secType: String, val kind: String, val region: String, val scale: Double)

// Key, secType, kind, region and scale of every tracked entry in shared/finance/world.ts WORLD_UNIVERSE (the shared
// fixture guards the copy).
val WORLD_META: Map<String, WorldMeta> = listOf(
    "SPX.CBOE|IND|index|americas|1", "NDX.NASDAQ|IND|index|americas|1", "INDU.CME|IND|index|americas|1",
    "RUT.RUSSELL|IND|index|americas|1",
    "SXXP.STOXX|IND|index|europe|1", "DAX.EUREX|IND|index|europe|1", "CAC40.MONEP|IND|index|europe|1",
    "UKX.FTSE|IND|index|europe|1",
    "OBX.OSE|IND|index|europe|1", "OSEBX.OSE|IND|index|europe|1", "OMXS30.OMS|IND|index|europe|1",
    "OMXC25.OMXC|IND|index|europe|1",
    "OMXH25.OMXH|IND|index|europe|1", "N225.OSE.JPN|IND|index|asia|1", "HSI.HKFE|IND|index|asia|1",
    "CSI300.SSE|IND|index|asia|1",
    "K200.KSE|IND|index|asia|1", "TAIEX.TWSE|IND|index|asia|1", "NIFTY50.NSE|IND|index|asia|1",
    "IBOV.BOVESPA|IND|index|americas|1",
    "URTH|STK|etf|americas|1", "ACWI|STK|etf|americas|1", "EXSA.IBIS|STK|etf|europe|1", "EWG|STK|etf|americas|1",
    "EWQ|STK|etf|americas|1",
    "EWU|STK|etf|americas|1", "ENOR|STK|etf|americas|1", "EWD|STK|etf|americas|1", "EDEN|STK|etf|americas|1",
    "EFNL|STK|etf|americas|1",
    "EWJ|STK|etf|americas|1", "EWH|STK|etf|americas|1", "ASHR|STK|etf|americas|1", "EWY|STK|etf|americas|1",
    "EWT|STK|etf|americas|1",
    "INDA|STK|etf|americas|1", "EWZ|STK|etf|americas|1", "AAPL|STK|stock|americas|1", "MSFT|STK|stock|americas|1",
    "NVDA|STK|stock|americas|1", "GOOGL|STK|stock|americas|1", "AMZN|STK|stock|americas|1", "META|STK|stock|americas|1",
    "AVGO|STK|stock|americas|1", "TSLA|STK|stock|americas|1", "BRK B|STK|stock|americas|1", "JPM|STK|stock|americas|1",
    "LLY|STK|stock|americas|1", "V|STK|stock|americas|1", "WMT|STK|stock|americas|1", "XOM|STK|stock|americas|1",
    "ORCL|STK|stock|americas|1", "MA|STK|stock|americas|1", "COST|STK|stock|americas|1", "ASML.AEB|STK|stock|europe|1",
    "SAP.IBIS|STK|stock|europe|1", "MC.SBF|STK|stock|europe|1", "NESN.EBS|STK|stock|europe|1",
    "ROP.EBS|STK|stock|europe|1",
    "AZN.LSE|STK|stock|europe|1", "SHEL.LSE|STK|stock|europe|1", "SIE.IBIS|STK|stock|europe|1",
    "TTE.SBF|STK|stock|europe|1",
    "NOVO.B.CPH|STK|stock|europe|1", "EQNR.OSE|STK|stock|europe|1", "DNB.OSE|STK|stock|europe|1",
    "ATCO.A.SFB|STK|stock|europe|1",
    "INVE.B.SFB|STK|stock|europe|1", "2330.TWSE|STK|stock|asia|1", "005930.KRX|STK|stock|asia|1",
    "7203.TSEJ|STK|stock|asia|1",
    "700.SEHK|STK|stock|asia|1", "9988.SEHK|STK|stock|asia|1", "6758.TSEJ|STK|stock|asia|1",
    "RELIANCE.NSE|STK|stock|asia|1",
    "2222.TADAWUL|STK|stock|asia|1", "600519.SEHKNTL|STK|stock|asia|1", "USD.NOK.IDEALPRO|CASH|fx|americas|1",
    "EUR.NOK.IDEALPRO|CASH|fx|americas|1", "EUR.USD.IDEALPRO|CASH|fx|americas|1", "TNX.CBOE|IND|rate|americas|0.1",
    "COIL.IPE|FUT|commodity|americas|1", "XAUUSD.SMART|CMDTY|commodity|americas|1",
    "BTC.PAXOS|CRYPTO|crypto|americas|1",
    "VIX.CBOE|IND|index|americas|1", "XLK|STK|etf|americas|1", "XLF|STK|etf|americas|1", "XLV|STK|etf|americas|1",
    "XLE|STK|etf|americas|1",
    "XLI|STK|etf|americas|1", "XLY|STK|etf|americas|1", "XLP|STK|etf|americas|1", "XLU|STK|etf|americas|1",
    "XLB|STK|etf|americas|1",
    "XLRE|STK|etf|americas|1", "XLC|STK|etf|americas|1",
).associate { line ->
    line.split("|").let { it[0] to WorldMeta(it[1], it[2], it[META_REGION], it[META_SCALE].toDouble()) }
}

private val REGION_ZONES =
    mapOf("asia" to "Asia/Kolkata", "europe" to "Europe/Berlin", "americas" to "America/New_York")
private fun dayIn(at: Long, zone: String) = Instant.ofEpochMilli(at).atZone(ZoneId.of(zone)).toLocalDate().toString()
private fun r6(n: Double) = Math.round(n * MICRO) / MICRO

// Which detail page a key opens: "stock" for tracked stocks, ETFs and watchlist symbols, "instrument" for other tracked
// keys, null when only the server knows (an opened instrument).
fun detailPage(key: String, watchlist: List<String>): String? {
    WORLD_META[key]?.let { return if (it.secType == "STK") "stock" else "instrument" }
    return if (key in watchlist) "stock" else null
}

@Serializable
data class WorldQuote(
    val last: Double? = null,
    val change: Double? = null,
    val priorClose: Double? = null,
    val at: Long = 0
)

@Serializable
data class InstrumentInput(
    val key: String,
    val row: WorldRow? = null,
    val quote: WorldQuote? = null,
    val bars: List<Bar> = emptyList(),
    val historyFrom: String? = null
)

@Serializable
data class InstrumentNumbers(
    val last: Double?,
    val at: Long?,
    val dayAbs: Double?,
    val changes: Changes,
    val bars: List<Bar>,
    val high52: Double?,
    val low52: Double?,
    val fromHighPct: Double?,
    val fromLowPct: Double?,
    val historyFrom: String?,
)

// The instrument page's numbers: closes in display units (TNX as a yield), day to 10Y change, the 52-week range from
// the
// closes and the latest price, and the first stored day when IB has less than 10 years. An opened instrument counts
// days in New York.
fun instrumentNumbers(p: InstrumentInput, now: Long): InstrumentNumbers {
    val meta = WORLD_META[p.key]
    val scale = meta?.scale ?: 1.0
    val zone = REGION_ZONES.getValue(meta?.region ?: "americas")
    val today = dayIn(now, zone)
    val bars = if (scale == 1.0) p.bars else p.bars.map { Bar(it.day, r6(it.close * scale)) }
    val q = p.quote
    val last = if (p.row != null) p.row.last else q?.last?.let { r6(it * scale) }
    val dayAbs = if (p.row != null) p.row.dayAbs else q?.change?.let { r6(it * scale) }
    val prior = q?.priorClose ?: if (q?.last != null && q.change != null) q.last - q.change else null
    val ch = if (p.row?.status == "ok") {
        p.row.changes
    } else {
        changes(
            bars,
            q?.let {
                ChangeQuote(
                    last,
                    if (it.change != null && prior != null && prior != 0.0) {
                        Math.round(it.change / prior * PCT_SCALE) / HUNDRED_D
                    } else {
                        null
                    },
                    dayIn(it.at, zone)
                )
            },
            today
        )
    }
    val year = bars.filter { it.day > plusDays(today, -DAYS_1Y) }.map { it.close } + listOfNotNull(last)
    val high52 = year.maxOrNull()
    val low52 = year.minOrNull()
    fun from(
        ref: Double?
    ) = if (last != null && ref != null && ref != 0.0) Math.round((last - ref) / ref * PCT_SCALE) / HUNDRED_D else null
    return InstrumentNumbers(
        last, p.row?.at ?: q?.at, dayAbs, ch, bars, high52, low52, from(high52), from(low52),
        p.historyFrom?.takeIf { it > plusDays(today, -DAYS_10Y) },
    )
}

// Heat colour step for a day change: 0 within ±0.25%, ±1 below 1%, ±2 below 2%, ±3 from 2%.
fun heatStep(dayPct: Double?): Int {
    if (dayPct == null) return 0
    val a = Math.abs(dayPct)
    val step = if (a < HEAT_FLAT_PCT) 0 else if (a < 1) 1 else if (a < 2) 2 else HEAT_MAX_STEP
    return if (dayPct < 0) -step else step
}

data class Movers(val gainers: List<WorldRow>, val losers: List<WorldRow>)

// Top gainers and losers by day % among the biggest companies plus watchlist stocks, from each listing's latest
// session.
fun movers(view: WorldView, n: Int, watchlist: List<WorldRow> = emptyList()): Movers {
    val rows = (view.companies.rows + watchlist).filter {
        it.kind == "stock" && it.status == "ok" && !it.stale && it.changes.day != null
    }.distinctBy { it.key }
    fun by(
        sign: Int
    ) = rows.filter { sign * it.changes.day!! > 0 }.sortedByDescending { sign * it.changes.day!! }.take(n)
    return Movers(by(1), by(-1))
}

// Watchlist stocks as Movers rows: STK entries with a day %, without the universe's ETFs.
fun watchMoverRows(watchlist: List<WatchEntry>, quotes: Map<String, Quote>): List<WorldRow> =
    watchlist.filter { it.secType == "STK" && WORLD_META[it.symbol]?.kind != "etf" }.map { e ->
        val q = quotes[e.symbol]
        WorldRow(
            key = e.symbol, name = e.name, symbol = e.symbol, kind = "stock", currency = e.currency,
            status = if (q?.dayPct != null) "ok" else "pending", last = q?.last, dayAbs = q?.dayAbs,
            changes = Changes(day = q?.dayPct, ytd = q?.ytdPct), at = q?.at,
        )
    }

@Serializable
data class SectorBar(val key: String, val symbol: String, val name: String, val value: Double?)

// The sector ETFs as signed bars for one range (day, m1 or ytd), biggest gain first, entries without a number last.
fun sectorRows(view: WorldView, range: String): List<SectorBar> = view.sectors.rows.filter { it.status == "ok" }.map {
    SectorBar(
        it.key,
        it.symbol,
        it.name,
        when (range) { "m1" -> it.changes.m1
            "ytd" -> it.changes.ytd
            else -> it.changes.day }
    )
}.sortedWith(compareBy<SectorBar> { it.value == null }.thenByDescending { it.value ?: 0.0 })

@Serializable
data class Tile(val key: String, val value: Double)

@Serializable
data class Rect(val key: String, val x: Double, val y: Double, val w: Double, val h: Double)

private fun r2(n: Double) = Math.round(n * HUNDRED) / HUNDRED_D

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

// The per-device portfolio switch, the same as web's portfolioShown: only "shown" shows it.
const val PORTFOLIO_PREF = "av.finance.portfolio"
fun portfolioShown(pref: String?): Boolean = pref == "shown"

// The Markets Ask Claude prompt, the same text as web's marketsAsk.
fun marketsAsk(view: WorldView?): String {
    val lines = MARKETS_ASK.toMutableList()
    if (view == null) return lines.joinToString("\n")
    val sections = listOf("Macro" to view.macro) + view.regions.map {
        "Indexes ${it.name}" to it
    } + listOf("Biggest companies" to view.companies, "US sectors" to view.sectors)
    for ((title, s) in sections) {
        val rows = s.rows.filter { it.status == "ok" && it.last != null }
        if (rows.isEmpty()) continue
        lines += listOf("", "$title:")
        rows.forEach { r ->
            lines += "- ${r.name}: ${fix2(r.last!!)}" + (
                r.changes.day?.let {
                    ", day ${signed(it)}%"
                } ?: ""
                ) + (r.changes.ytd?.let { ", YTD ${signed(it)}%" } ?: "")
        }
    }
    return lines.joinToString("\n")
}

// The plain sentence an index or company row without numbers shows (shared/finance/world.ts noDataText). Stored
// reasons stay as written, so older wording such as the bracketed subscription hint maps to the same sentence.
fun noDataText(status: String, reason: String?): String {
    if (status != "unavailable") return "Not synced yet"
    val r = reason.orEmpty().lowercase()
    return when {
        "no contract" in r -> "IB has no contract for this."
        "no prices" in r -> "IB sends no prices, the market data subscription may be missing."
        else -> "No data from IB."
    }
}

private const val HOUR_MS = 3_600_000L

// The page's one "as of" time (web financeLogic.ts newestAsOf): the newest known section time.
fun newestAsOf(times: List<Long?>): Long? = times.filterNotNull().maxOrNull()

// A section names its own time only when it is more than an hour from the page's (web ownAsOf).
fun ownAsOf(asOf: Long?, at: Long?) = asOf != null && at != null && Math.abs(at - asOf) > HOUR_MS

fun marketsAsOf(w: WorldView): Long? {
    val sections = listOf(w.macro) + w.regions + w.companies + w.sectors
    return newestAsOf(sections.map { it.asOf })
}
