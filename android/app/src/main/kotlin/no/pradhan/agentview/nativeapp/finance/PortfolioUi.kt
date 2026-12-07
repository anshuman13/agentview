package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.ShareBar
import no.pradhan.agentview.nativeapp.ui.ShareSlice
import no.pradhan.agentview.nativeapp.ui.StatTile
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.statChange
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
private val SOURCE_LABEL = mapOf(
    "twr" to "Time-weighted return, deposits excluded",
    "value" to "NOK value, deposits count as gains"
)

fun localDay(now: Long): String = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

// The first screen: the total with its change over the range, and the one value line it explains.
@Composable
fun Overview(data: FinanceData, now: Long, modifier: Modifier = Modifier) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val today = localDay(now)
    val s = remember(data) { summary(data) }
    val pts = remember(data.snapshots, range, today) { valueSeries(data.snapshots, range, today) }
    val change = if (pts.size > 1) pts.last().valueNok - pts.first().valueNok else null
    Column(
        modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        StatTile(
            "Total",
            nok(s.totalNok),
            change = if (pts.size > 1) statChange(pts.last().valueNok, pts.first().valueNok) else null,
            note = listOfNotNull(change?.let { "${signedNok(it)} in $range" }, s.note.ifEmpty { null })
                .joinToString(" · ")
                .ifEmpty { null }
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            SERIES_RANGES.forEach { r -> Chip(r, { range = r }, on = r == range) }
        }
        if (pts.isEmpty()) {
            Hint("No values in this range")
        } else {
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
    Column {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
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

private class Split(val label: String, val noun: String, val rows: List<ShareSlice>)

// The top of the Holdings page: one share bar (accounts when two or more, else currencies), the others behind a row.
@Composable
fun Allocation(data: FinanceData, market: MarketData?, modifier: Modifier = Modifier) {
    val splits = remember(data, market) {
        val s = summary(data)
        listOf(
            Split("Accounts", "accounts", s.byAccount.slices().takeIf { it.size > 1 } ?: emptyList()),
            Split("Currencies", "currencies", s.byCurrency.slices()),
            Split("Sectors", "sectors", sectorShares(data, market ?: MarketData()).slices()),
        ).filter { it.rows.isNotEmpty() }
    }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val first = splits.firstOrNull() ?: return
    val pad = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
    Column(modifier.fillMaxWidth()) {
        ShareBar(first.label, first.rows, ::nok, pad, min = 1)
        splits.drop(1).forEach { sp ->
            SettingsRow(
                sp.label,
                hint = "${sp.rows.size} ${sp.noun}",
                onClick = { open = sp.label.takeIf { it != open } }
            )
            if (open == sp.label) ShareBar(sp.label, sp.rows, ::nok, pad, min = 1)
        }
    }
}

// Below the holdings: the portfolio against SPY and QQQ, drawdown, gains and gain per holding.
@Composable
fun Returns(hub: Hub, data: FinanceData, now: Long, modifier: Modifier = Modifier) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val today = localDay(now)
    val gains = remember(data) { gainBars(data) }
    val dd = remember(data.snapshots, range, today) { drawdown(valueSeries(data.snapshots, range, today)) }
    val realised = remember(data.txns) { realisedGain(data.txns) }
    val gap = remember(data) { holdingRows(data).firstNotNullOfOrNull { tradeGap(data, it.symbol) } }
    val tax = remember(data) { taxEstimate(holdingRows(data).map { it.gainNok }) }
    val unrealised = tax.gainsNok + tax.lossesNok
    Column(modifier) {
        SectionHeader("Returns", action = { SERIES_RANGES.forEach { r -> Chip(r, { range = r }, on = r == range) } })
        Column(
            Modifier.padding(horizontal = Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            VsIndexes(hub, data, range, today)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                StatTile("From peak", pctText(dd.currentPct), Modifier.weight(1f), tone = statTone(dd.currentPct))
                StatTile(
                    "Largest drop, $range",
                    pctText(dd.maxPct),
                    Modifier.weight(1f),
                    note = if (dd.peakDay != null && dd.troughDay != null) "${dd.peakDay} to ${dd.troughDay}" else null,
                    tone = statTone(dd.maxPct)
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                StatTile(
                    "Realised",
                    signedNok(realised.totalNok),
                    Modifier.weight(1f),
                    note = when {
                        gap != null -> tradeGapNote(gap)
                        realised.skipped > 0 -> "${realised.skipped} sells without cost skipped"
                        else -> "Sells against average cost"
                    },
                    tone = statTone(realised.totalNok)
                )
                StatTile(
                    "Unrealised",
                    signedNok(unrealised),
                    Modifier.weight(1f),
                    note = "Current holdings",
                    tone = statTone(unrealised)
                )
            }
            StatTile("Tax estimate", nok(tax.taxNok), note = tax.note.ifEmpty { null })
        }
        SectionHeader("Gain per holding")
        Column(Modifier.padding(horizontal = Tokens.listPad)) {
            BarChart(
                gains.map { BarRow(it.symbol.ifEmpty { it.name }, it.symbol.ifEmpty { it.name }, it.gainNok) },
                ::nok,
                "Gain per holding in NOK"
            )
        }
    }
}
