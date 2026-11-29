package no.pradhan.agentview.nativeapp.finance

import java.time.LocalDate
import kotlinx.serialization.Serializable

// shared/world.ts: the view logic of the Markets page, tested on shared/fixtures/world.json.
@Serializable
data class ChangeQuote(val last: Double? = null, val dayPct: Double? = null, val day: String? = null)

@Serializable
data class Changes(val day: Double? = null, val m1: Double? = null, val ytd: Double? = null, val y1: Double? = null, val y5: Double? = null, val y10: Double? = null)

private fun plusDays(day: String, n: Long) = LocalDate.parse(day).plusDays(n).toString()
private fun pct(last: Double, ref: Double?) = if (ref == null || ref == 0.0) null else Math.round((last - ref) / ref * 10000) / 100.0

// Day, 1M, YTD, 1Y, 5Y and 10Y change in percent, counted back from the newest price day; null before the first stored day.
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
        before.lastOrNull { it.day <= target }?.close ?: before.firstOrNull()?.takeIf { it.day <= plusDays(target, 7) }?.close
    fun back(days: Long) = pct(end.close, ref(plusDays(end.day, -days)))
    return Changes(
        day = if (fresh && quote?.dayPct != null) quote.dayPct else pct(end.close, before.lastOrNull()?.close),
        m1 = back(30),
        ytd = pct(end.close, ref("${end.day.take(4).toInt() - 1}-12-31")),
        y1 = back(365),
        y5 = back(1826),
        y10 = back(3652),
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
    val key: String, val name: String = "", val symbol: String = "", val kind: String = "", val country: String = "", val currency: String = "",
    val status: String = "pending", val reason: String? = null, val via: String? = null, val label: String? = null,
    val last: Double? = null, val dayAbs: Double? = null, val changes: Changes = Changes(), val day: String? = null, val stale: Boolean = false,
    val at: Long? = null, val spark: Sparkline = Sparkline(emptyList(), null), val cap: Double? = null,
)

@Serializable
data class WorldSection(val rows: List<WorldRow> = emptyList(), val asOf: Long? = null, val error: String? = null, val name: String? = null, val sharesAsOf: String? = null, val notSized: Int = 0)

@Serializable
data class WorldView(val macro: WorldSection = WorldSection(), val regions: List<WorldSection> = emptyList(), val companies: WorldSection = WorldSection(), val sectors: WorldSection = WorldSection())

// Heat colour step for a day change: 0 within ±0.25%, ±1 below 1%, ±2 below 2%, ±3 from 2%.
fun heatStep(dayPct: Double?): Int {
    if (dayPct == null) return 0
    val a = Math.abs(dayPct)
    val step = if (a < 0.25) 0 else if (a < 1) 1 else if (a < 2) 2 else 3
    return if (dayPct < 0) -step else step
}

data class Movers(val gainers: List<WorldRow>, val losers: List<WorldRow>)

// Top gainers and losers by day % among the biggest companies plus watchlist stocks, from each listing's latest session.
fun movers(view: WorldView, n: Int, watchlist: List<WorldRow> = emptyList()): Movers {
    val rows = (view.companies.rows + watchlist).filter { it.kind == "stock" && it.status == "ok" && !it.stale && it.changes.day != null }.distinctBy { it.key }
    fun by(sign: Int) = rows.filter { sign * it.changes.day!! > 0 }.sortedByDescending { sign * it.changes.day!! }.take(n)
    return Movers(by(1), by(-1))
}

@Serializable
data class SectorBar(val key: String, val symbol: String, val name: String, val value: Double?)

// The sector ETFs as signed bars for one range (day, m1 or ytd), biggest gain first, entries without a number last.
fun sectorRows(view: WorldView, range: String): List<SectorBar> = view.sectors.rows.filter { it.status == "ok" }.map {
    SectorBar(it.key, it.symbol, it.name, when (range) { "m1" -> it.changes.m1; "ytd" -> it.changes.ytd; else -> it.changes.day })
}.sortedWith(compareBy<SectorBar> { it.value == null }.thenByDescending { it.value ?: 0.0 })

@Serializable
data class Tile(val key: String, val value: Double)

@Serializable
data class Rect(val key: String, val x: Double, val y: Double, val w: Double, val h: Double)

private fun r2(n: Double) = Math.round(n * 100) / 100.0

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
    var x = 0.0; var y = 0.0; var w = width; var h = height; var i = 0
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
            out.add(if (across) Rect(key, r2(x), r2(at), r2(thick), r2(len)) else Rect(key, r2(at), r2(y), r2(len), r2(thick)))
            at += len
        }
        if (across) { x += thick; w -= thick } else { y += thick; h -= thick }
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
    val sections = listOf("Macro" to view.macro) + view.regions.map { "Indexes ${it.name}" to it } + listOf("Biggest companies" to view.companies, "US sectors" to view.sectors)
    for ((title, s) in sections) {
        val rows = s.rows.filter { it.status == "ok" && it.last != null }
        if (rows.isEmpty()) continue
        lines += listOf("", "$title:")
        rows.forEach { r ->
            lines += "- ${r.name}: ${fix2(r.last!!)}" + (r.changes.day?.let { ", day ${signed(it)}%" } ?: "") + (r.changes.ytd?.let { ", YTD ${signed(it)}%" } ?: "")
        }
    }
    return lines.joinToString("\n")
}
