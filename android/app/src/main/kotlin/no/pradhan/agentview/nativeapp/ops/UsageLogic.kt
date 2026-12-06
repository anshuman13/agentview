package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val ROUND4_SCALE = 10000
private const val ROUND4_SCALE_D = 10000.0
private const val MINUTE_MS_D = 60_000.0
private const val MINUTES_PER_DAY = 1440
private const val MINUTES_PER_HOUR = 60
private const val DAY_OF_MONTH_INDEX = 8
private const val TENTHS = 10
private const val TENTHS_D = 10.0
private const val BILLION = 1e9
private const val MILLION = 1e6
private const val THOUSAND = 1e3

// shared/protocol.ts UsageReport, read by web/src/ops/usageLogic.ts.
@Serializable data class UsageWindow(val pct: Double = 0.0, val resetsAt: Long? = null)

@Serializable data class UsageModel(val name: String = "", val pct: Double = 0.0, val resetsAt: Long? = null)

@Serializable data class UsageExtra(
    val enabled: Boolean = false,
    val limit: Double? = null,
    val used: Double? = null,
    val pct: Double? = null,
    val currency: String? = null
)

@Serializable data class UsageLatest(
    val at: Long = 0,
    val fiveHour: UsageWindow? = null,
    val week: UsageWindow? = null,
    val models: List<UsageModel> = emptyList(),
    val extra: UsageExtra? = null
)

@Serializable data class UsagePoint(val at: Long = 0, val fiveHour: Double? = null, val week: Double? = null)

@Serializable data class UsageDay(
    val day: String = "",
    val input: Long = 0,
    val output: Long = 0,
    val cacheWrite: Long = 0,
    val cacheRead: Long = 0
)

@Serializable data class UsageAccount(
    val account: String = "",
    val name: String = "",
    val latest: UsageLatest? = null,
    val series: List<UsagePoint> = emptyList(),
    val days: List<UsageDay> = emptyList()
)

@Serializable data class UsageReport(val accounts: List<UsageAccount> = emptyList())

fun parseUsage(body: String): UsageReport = protocolJson.decodeFromString(UsageReport.serializer(), body)

private const val HOUR = 3_600_000L
private const val WEEK = 7 * 24 * HOUR
val TOKEN_KINDS = listOf("input", "output", "cacheWrite", "cacheRead")
val TOKEN_LABEL =
    mapOf("input" to "Input", "output" to "Output", "cacheWrite" to "Cache write", "cacheRead" to "Cache read")
private val MODEL_LABEL =
    mapOf("seven_day_opus" to "Opus", "seven_day_sonnet" to "Sonnet", "seven_day_oauth_apps" to "OAuth apps")

private fun round4(n: Double) = Math.round(n * ROUND4_SCALE) / ROUND4_SCALE_D
private fun num(n: Double) = if (n == Math.floor(n) && !n.isInfinite()) n.toLong().toString() else n.toString()

data class LimitRow(val label: String, val pct: Int, val text: String)
data class UsagePt(val x: Double, val y: Double)
data class DayBar(val day: String, val label: String, val total: Long, val parts: List<Double>)
data class UsageLines(val fiveHour: List<UsagePt>, val week: List<UsagePt>)

fun UsageDay.kind(k: String): Long = when (k) { "input" -> input
    "output" -> output
    "cacheWrite" -> cacheWrite
    else -> cacheRead }

// "resets in 2h 30m", "resets in 3d 20h"; empty when the reset time is unknown.
fun resetText(resetsAt: Long?, now: Long): String {
    if (resetsAt == null) return ""
    val m = maxOf(0L, Math.round((resetsAt - now) / MINUTE_MS_D))
    val d = m / MINUTES_PER_DAY
    val h = (m % MINUTES_PER_DAY) / MINUTES_PER_HOUR
    val min = m % MINUTES_PER_HOUR
    val text = if (d > 0) "${d}d ${h}h" else if (h > 0) "${h}h ${min}m" else "${min}m"
    return "resets in $text"
}

private fun windowRow(label: String, pct: Double, resetsAt: Long?, now: Long) = LimitRow(
    label,
    Math.round(pct).toInt(),
    resetText(resetsAt, now)
)

// The bars on a card: 5-hour, weekly, per-model weekly, then monthly extra usage.
fun limitRows(latest: UsageLatest?, now: Long): List<LimitRow> {
    if (latest == null) return emptyList()
    val rows = mutableListOf<LimitRow>()
    latest.fiveHour?.let { rows += windowRow("5-hour", it.pct, it.resetsAt, now) }
    latest.week?.let { rows += windowRow("Weekly", it.pct, it.resetsAt, now) }
    for (m in latest.models) rows += windowRow(MODEL_LABEL[m.name] ?: m.name, m.pct, m.resetsAt, now)
    latest.extra?.let { x ->
        val text = if (!x.enabled) {
            "off"
        } else if (x.used != null && x.limit != null) {
            "${num(x.used)} of ${num(x.limit)}" + (
                x.currency?.takeIf {
                    it.isNotEmpty()
                }?.let { " $it" } ?: ""
                )
        } else {
            ""
        }
        rows += LimitRow("Extra usage", Math.round(x.pct ?: 0.0).toInt(), text)
    }
    return rows
}

// 7-day line points: x from 0 (a week ago) to 1 (now), y in percent; samples without the window are skipped.
fun seriesLines(series: List<UsagePoint>, now: Long): UsageLines {
    val start = now - WEEK
    fun line(pick: (UsagePoint) -> Double?) = series.filter { pick(it) != null && it.at >= start }.map {
        UsagePt(
            round4((it.at - start).toDouble() / WEEK),
            pick(it)!!
        )
    }
    return UsageLines(line { it.fiveHour }, line { it.week })
}

private fun dayTotal(d: UsageDay) = TOKEN_KINDS.sumOf { d.kind(it) }

// Stacked bars: each part's height as a share of the busiest day, in TOKEN_KINDS order.
fun dayBars(days: List<UsageDay>): List<DayBar> {
    val max = days.maxOfOrNull(::dayTotal)?.coerceAtLeast(0) ?: 0
    return days.map { d ->
        DayBar(
            d.day,
            (d.day.drop(DAY_OF_MONTH_INDEX).toIntOrNull() ?: 0).toString(),
            dayTotal(d),
            TOKEN_KINDS.map { if (max > 0) round4(d.kind(it).toDouble() / max) else 0.0 }
        )
    }
}

fun tokenTotals(days: List<UsageDay>): Map<String, Long> = TOKEN_KINDS.associateWith { k -> days.sumOf { it.kind(k) } }

fun tokens(n: Long): String {
    fun short(v: Double, unit: String) = num(Math.round(v * TENTHS) / TENTHS_D) + unit
    return if (n >= BILLION) {
        short(
            n / BILLION,
            "B"
        )
    } else if (n >= MILLION) short(n / MILLION, "M") else if (n >= THOUSAND) short(n / THOUSAND, "k") else n.toString()
}

// Heights of one stacked day bar's parts: each part keeps its share of the bar, but a part that is not zero is at least
// `min` tall, taken from the tallest part, so the bar's total height stays the day's total.
fun segmentHeights(parts: List<Double>, min: Double): List<Double> {
    val raised = parts.map { if (it > 0 && it < min) min else it }
    val extra = raised.sum() - parts.sum()
    val top = raised.indices.maxByOrNull { raised[it] }
    return if (top == null || extra <= 0 || raised[top] - extra < min) {
        parts
    } else {
        raised.mapIndexed { i, h -> if (i == top) h - extra else h }
    }
}

// An end of the day bars' axis, "7 Nov", from the day's ISO date.
fun axisDay(day: String?): String = day?.let {
    runCatching {
        LocalDate.parse(it).format(DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH))
    }.getOrDefault(it)
}.orEmpty()

// What TalkBack reads for the 7-day line chart: the newest 5-hour and weekly values.
fun linesSummary(lines: UsageLines): String {
    val now = listOfNotNull(
        lines.fiveHour.lastOrNull()?.let { "5-hour ${Math.round(it.y)}%" },
        lines.week.lastOrNull()?.let { "weekly ${Math.round(it.y)}%" }
    )
    return "5-hour and weekly use over the last 7 days, now ${now.joinToString(", ")}"
}

// What TalkBack reads for the day bars: the period, then each kind's total, as the legend under them shows.
fun barsSummary(days: List<UsageDay>): String {
    val totals = tokenTotals(days)
    val period = if (days.isEmpty()) "" else " from ${axisDay(days.first().day)} to ${axisDay(days.last().day)}"
    val kinds = TOKEN_KINDS.joinToString(", ") { "${TOKEN_LABEL[it]} ${tokens(totals[it] ?: 0)}" }
    return "Tokens per day$period: $kinds"
}
