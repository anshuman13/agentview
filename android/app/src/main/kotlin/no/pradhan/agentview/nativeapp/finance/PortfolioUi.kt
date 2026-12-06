package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.ShareBar
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.Hint
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

private const val REBASE_START = 100

// Value chart and portfolio detail (web/src/finance/Portfolio.tsx).
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun nok(n: Double) = "${NumberFormat.getIntegerInstance(NB).format(Math.round(n))} NOK"
private fun signedNok(n: Double) = "${if (n > 0) "+" else ""}${nok(n)}"
private fun one(n: Double): String = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 1 }.format(n)
private val VIEW_LABEL = mapOf("value" to "Value", "vs" to "vs SPY QQQ")
private val SOURCE_LABEL = mapOf(
    "twr" to "Time-weighted return, deposits excluded",
    "value" to "NOK value, deposits count as gains"
)

fun localDay(now: Long): String = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

@Composable
fun ValueChart(
    hub: Hub,
    data: FinanceData,
    range: String,
    view: String,
    now: Long,
    onRange: (String) -> Unit,
    onView: (String) -> Unit
) {
    val today = localDay(now)
    Column {
        SectionHeader("Value", action = { SERIES_RANGES.forEach { r -> Chip(r, { onRange(r) }, on = r == range) } })
        Row(
            Modifier.fillMaxWidth().horizontalScroll(
                rememberScrollState()
            ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)
        ) {
            VIEW_LABEL.forEach { (v, label) -> Chip(label, { onView(v) }, on = v == view) }
        }
        if (view == "vs") VsIndexes(hub, data, range, today) else ValueLine(data, range, today)
    }
}

@Composable
private fun ValueLine(data: FinanceData, range: String, today: String) {
    val pts = remember(data.snapshots, range, today) { valueSeries(data.snapshots, range, today) }
    if (pts.isEmpty()) {
        Hint("No values in this range")
        return
    }
    val change = if (pts.size > 1) pts.last().valueNok - pts.first().valueNok else 0.0
    Group {
        Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            Text(signedNok(change), style = Type.callout.merge(tnum), color = tone(change))
            LineChart(
                listOf(
                    ChartSeries("value", color = chartColor(0), points = pts.map { ChartPoint(it.day, it.valueNok) })
                ),
                ::nok,
                "Total value in NOK, $range"
            )
        }
    }
}

// SPY and QQQ come from their stock pages (2 years of closes); the market route only has 3 months.
@Composable
private fun VsIndexes(hub: Hub, data: FinanceData, range: String, today: String) {
    val (spy) = rememberLoad("stock", "SPY") { hub.finance.stock("SPY") }
    val (qqq) = rememberLoad("stock", "QQQ") { hub.finance.stock("QQQ") }
    val line = remember(
        data.snapshots,
        range,
        today
    ) { portfolioLine(data.snapshots, valueSeries(data.snapshots, range, today), range, today) }
    val lines = remember(line, spy.data, qqq.data, range, today) {
        rebased(
            listOf(
                Line("Portfolio", line.points),
                Line("SPY", spy.data?.bars ?: emptyList()),
                Line("QQQ", qqq.data?.bars ?: emptyList())
            ),
            range,
            today
        )
    }
    val missing = INDEX_SYMBOLS.filterIndexed { i, _ -> lines[i + 1].points.isEmpty() }
    Group {
        Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            Text(SOURCE_LABEL[line.source] ?: "", style = Type.caption, color = av.fgMuted)
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
                verticalAlignment = Alignment.CenterVertically
            ) {
                lines.forEach { l ->
                    val last = l.points.lastOrNull()?.close ?: return@forEach
                    val d = last - REBASE_START
                    Text(
                        "${l.key} ${if (d > 0) "+" else ""}${one(d)}%",
                        style = Type.callout.merge(tnum),
                        color = tone(d)
                    )
                }
            }
            LineChart(
                lines.mapIndexed { i, l ->
                    ChartSeries(
                        l.key,
                        l.key,
                        chartColor(i),
                        l.points.map { ChartPoint(it.day, it.close) }
                    )
                },
                ::one,
                "Portfolio vs SPY and QQQ, rebased to 100, $range",
                baseline = 100.0,
            )
            if (missing.isNotEmpty()) {
                Text(
                    "No price history for ${missing.joinToString(" and ")} yet",
                    style = Type.caption,
                    color = av.fgMuted
                )
            }
        }
    }
}

private fun pctText(n: Double?) = if (n == null) "-" else "${one(n)}%"

@Composable
fun Stat(label: String, value: String, modifier: Modifier = Modifier, color: Color = av.fg, note: String = "") {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.sp1)) {
        Text(label, style = Type.caption, color = av.fgMuted)
        Text(value, style = Type.callout.merge(tnum), color = color)
        if (note.isNotEmpty()) Text(note, style = Type.caption, color = av.fgMuted)
    }
}

@Composable
private fun SubHead(text: String, action: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().padding(top = Tokens.sp3),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text, style = Type.label, color = av.fgMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) { action() }
    }
}

@Composable
fun Portfolio(data: FinanceData, market: MarketData?, now: Long) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val today = localDay(now)
    val gains = remember(data) { gainBars(data) }
    val currencies = remember(data) { summary(data).byCurrency }
    val sectors = remember(data, market) { sectorShares(data, market ?: MarketData()) }
    val dd = remember(data.snapshots, range, today) { drawdown(valueSeries(data.snapshots, range, today)) }
    val realised = remember(data.txns) { realisedGain(data.txns) }
    val gap = remember(data) { holdingRows(data).firstNotNullOfOrNull { tradeGap(data, it.symbol) } }
    val tax = remember(data) { taxEstimate(holdingRows(data).map { it.gainNok }) }
    val unrealised = tax.gainsNok + tax.lossesNok
    Column {
        SectionHeader("Portfolio")
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                SubHead("Gain per holding")
                BarChart(
                    gains.map { BarRow(it.symbol, it.symbol.ifEmpty { it.name }, it.gainNok) },
                    ::nok,
                    "Gain per holding in NOK"
                )
                ShareBar("Currencies", currencies.slices(), ::nok, min = 1)
                ShareBar("Sectors", sectors.slices(), ::nok, min = 1)
                SubHead("Drawdown") { SERIES_RANGES.forEach { r -> Chip(r, { range = r }, on = r == range) } }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                    Stat("From peak", pctText(dd.currentPct), Modifier.weight(1f), tone(dd.currentPct))
                    Stat(
                        "Largest, $range",
                        pctText(dd.maxPct),
                        Modifier.weight(1f),
                        tone(dd.maxPct),
                        if (dd.peakDay != null && dd.troughDay != null) "${dd.peakDay} to ${dd.troughDay}" else ""
                    )
                }
                SubHead("Gains")
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                    Stat(
                        "Realised",
                        signedNok(realised.totalNok),
                        Modifier.weight(1f),
                        tone(realised.totalNok),
                        when { gap != null -> tradeGapNote(
                            gap
                        )
                            realised.skipped > 0 -> "${realised.skipped} sells without cost skipped"
                            else -> "Sells against average cost" }
                    )
                    Stat("Unrealised", signedNok(unrealised), Modifier.weight(1f), tone(unrealised), "Current holdings")
                }
                Stat("Tax estimate", nok(tax.taxNok), note = tax.note)
            }
        }
    }
}
