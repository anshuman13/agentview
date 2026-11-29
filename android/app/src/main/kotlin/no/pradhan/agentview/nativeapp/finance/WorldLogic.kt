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
