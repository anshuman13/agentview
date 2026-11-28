package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.Hint

// Value chart and portfolio detail (web/src/finance/Portfolio.tsx).
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun nok(n: Double) = "${NumberFormat.getIntegerInstance(NB).format(Math.round(n))} NOK"
private fun signedNok(n: Double) = "${if (n > 0) "+" else ""}${nok(n)}"
private fun one(n: Double): String = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 1 }.format(n)
private val VIEW_LABEL = mapOf("value" to "Value", "vs" to "vs SPY QQQ")
private val SOURCE_LABEL = mapOf("twr" to "Time-weighted return, deposits excluded", "value" to "NOK value, deposits count as gains")

fun localDay(now: Long): String = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg; n > 0 -> av.ok; else -> av.err }

@Composable
fun ValueChart(hub: Hub, data: FinanceData, range: String, view: String, now: Long, onRange: (String) -> Unit, onView: (String) -> Unit) {
    val today = localDay(now)
    Column {
        SectionHeader("Value", action = { SERIES_RANGES.forEach { r -> Chip(r, { onRange(r) }, on = r == range) } })
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            VIEW_LABEL.forEach { (v, label) -> Chip(label, { onView(v) }, on = v == view) }
        }
        if (view == "vs") VsIndexes(hub, data, range, today) else ValueLine(data, range, today)
    }
}

@Composable
private fun ValueLine(data: FinanceData, range: String, today: String) {
    val pts = remember(data.snapshots, range, today) { valueSeries(data.snapshots, range, today) }
    if (pts.isEmpty()) { Hint("No values in this range"); return }
    val change = if (pts.size > 1) pts.last().valueNok - pts.first().valueNok else 0.0
    Group {
        Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            Text(signedNok(change), style = Type.callout.merge(tnum), color = tone(change))
            LineChart(listOf(ChartSeries("value", color = chartColor(0), points = pts.map { ChartPoint(it.day, it.valueNok) })), ::nok, "Total value in NOK, $range")
        }
    }
}

// SPY and QQQ come from their stock pages (2 years of closes); the market route only has 3 months.
@Composable
private fun VsIndexes(hub: Hub, data: FinanceData, range: String, today: String) {
    val (spy) = rememberLoad("stock", "SPY") { parseStock(hub.api.get("/api/finance/stock?symbol=SPY")) }
    val (qqq) = rememberLoad("stock", "QQQ") { parseStock(hub.api.get("/api/finance/stock?symbol=QQQ")) }
    val line = remember(data.snapshots, range, today) { portfolioLine(data.snapshots, valueSeries(data.snapshots, range, today), range, today) }
    val lines = remember(line, spy.data, qqq.data, range, today) {
        rebased(listOf(Line("Portfolio", line.points), Line("SPY", spy.data?.bars ?: emptyList()), Line("QQQ", qqq.data?.bars ?: emptyList())), range, today)
    }
    val missing = INDEX_SYMBOLS.filterIndexed { i, _ -> lines[i + 1].points.isEmpty() }
    Group {
        Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            Text(SOURCE_LABEL[line.source] ?: "", style = Type.caption, color = av.fgMuted)
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp6), verticalAlignment = Alignment.CenterVertically) {
                lines.forEach { l ->
                    val last = l.points.lastOrNull()?.close ?: return@forEach
                    val d = last - 100
                    Text("${l.key} ${if (d > 0) "+" else ""}${one(d)}%", style = Type.callout.merge(tnum), color = tone(d))
                }
            }
            LineChart(
                lines.mapIndexed { i, l -> ChartSeries(l.key, l.key, chartColor(i), l.points.map { ChartPoint(it.day, it.close) }) },
                ::one, "Portfolio vs SPY and QQQ, rebased to 100, $range", baseline = 100.0,
            )
            if (missing.isNotEmpty()) Text("No price history for ${missing.joinToString(" and ")} yet", style = Type.caption, color = av.fgMuted)
        }
    }
}
