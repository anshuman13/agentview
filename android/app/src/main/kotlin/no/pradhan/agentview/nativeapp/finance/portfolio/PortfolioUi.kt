package no.pradhan.agentview.nativeapp.finance.portfolio

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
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
import no.pradhan.agentview.nativeapp.finance.BigNumber
import no.pradhan.agentview.nativeapp.finance.FinanceData
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.HiddenNumber
import no.pradhan.agentview.nativeapp.finance.INDEX_SYMBOLS
import no.pradhan.agentview.nativeapp.finance.Line
import no.pradhan.agentview.nativeapp.finance.MarketData
import no.pradhan.agentview.nativeapp.finance.NotUpdated
import no.pradhan.agentview.nativeapp.finance.Realised
import no.pradhan.agentview.nativeapp.finance.SERIES_RANGES
import no.pradhan.agentview.nativeapp.finance.Sectors
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.finance.changeSince
import no.pradhan.agentview.nativeapp.finance.dividendsAndFees
import no.pradhan.agentview.nativeapp.finance.drawdown
import no.pradhan.agentview.nativeapp.finance.finance
import no.pradhan.agentview.nativeapp.finance.gainBars
import no.pradhan.agentview.nativeapp.finance.holdingRows
import no.pradhan.agentview.nativeapp.finance.kroner
import no.pradhan.agentview.nativeapp.finance.lineChange
import no.pradhan.agentview.nativeapp.finance.localDay
import no.pradhan.agentview.nativeapp.finance.nokText
import no.pradhan.agentview.nativeapp.finance.portfolioLine
import no.pradhan.agentview.nativeapp.finance.realisedGain
import no.pradhan.agentview.nativeapp.finance.rebased
import no.pradhan.agentview.nativeapp.finance.sectorShares
import no.pradhan.agentview.nativeapp.finance.slices
import no.pradhan.agentview.nativeapp.finance.statTone
import no.pradhan.agentview.nativeapp.finance.summary
import no.pradhan.agentview.nativeapp.finance.taxEstimate
import no.pradhan.agentview.nativeapp.finance.tone
import no.pradhan.agentview.nativeapp.finance.tradeGap
import no.pradhan.agentview.nativeapp.finance.tradeGapNote
import no.pradhan.agentview.nativeapp.finance.valueSeries
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.Loaded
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
import java.text.NumberFormat
import java.util.Locale

private const val REBASE_START = 100

// The Portfolio tab, and the allocation and returns of its Holdings page.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun signedNok(n: Double) = "${if (n > 0) "+" else ""}${nokText(n)}"
private fun one(n: Double): String = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 1 }.format(n)
private val SOURCE_LABEL = mapOf(
    "twr" to "Time-weighted return, deposits excluded",
    "value" to "NOK value, deposits count as gains"
)

// What the Portfolio tab and its pages read. While mine is false no amount is shown.
internal class PortfolioView(
    val load: Loaded<FinanceData>,
    val market: MarketData?,
    val mine: Boolean,
    val now: Long
)

internal class PortfolioActs(
    val onPage: (FinancePage) -> Unit,
    val onShow: () -> Unit,
    val onUpload: () -> Unit,
    val onRetry: () -> Unit
)

// The Interactive Brokers portfolio: its value with the line, then a row for each page.
internal fun LazyListScope.portfolio(view: PortfolioView, acts: PortfolioActs) {
    val data = view.load.data
    if (data == null) {
        item(key = "wait") { Waiting("your portfolio", view.load.error, acts.onRetry) }
        return
    }
    if (view.load.error.isNotEmpty()) item(key = "old") { NotUpdated(acts.onRetry) }
    if (data.accounts.isEmpty()) {
        item(key = "none") {
            EmptyState("No portfolio yet", small = false, action = { Button("Upload statement", acts.onUpload) })
        }
        return
    }
    item(key = "value") {
        if (view.mine) ValueOverTime(data, localDay(view.now)) else HiddenNumber(acts.onShow)
    }
    item(key = "rows") { PortfolioRows(data, view.mine, acts.onPage) }
}

@Composable
private fun ValueOverTime(data: FinanceData, today: String) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val s = remember(data) { summary(data) }
    val line = remember(data.snapshots, range, today) {
        valueSeries(data.snapshots, range, today).map { ChartPoint(it.day, it.valueNok) }
    }
    Column {
        BigNumber(kroner(s.totalNok), changeSince(line, today), lineChange(line), s.note.ifEmpty { null })
        Column(Modifier.padding(horizontal = Tokens.listPad)) {
            LineChart(
                listOf(ChartSeries("value", color = chartColor(0), points = line)),
                ::nokText,
                "Total value in NOK, $range"
            )
        }
        ChipRow { SERIES_RANGES.forEach { r -> Chip(r, { range = r }, on = r == range) } }
    }
}

@Composable
private fun PortfolioRows(data: FinanceData, mine: Boolean, onPage: (FinancePage) -> Unit) = Column {
    val row = @Composable { page: FinancePage, value: String ->
        FactRow(page.title, value, leads = true, onClick = { onPage(page) })
    }
    val failed = data.accounts.any { it.lastError != null }
    row(FinancePage.Accounts, if (failed) "Sync failed" else "${data.accounts.size}")
    if (mine) {
        row(FinancePage.Holdings, "${holdingRows(data).size}")
        row(FinancePage.Transactions, "${data.txns.size}")
        if (dividendsAndFees(data).years.isNotEmpty()) row(FinancePage.Dividends, "")
    }
}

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
        ShareBar(first.label, first.rows, ::nokText, pad, min = 1)
        splits.drop(1).forEach { sp ->
            SettingsRow(
                sp.label,
                hint = "${sp.rows.size} ${sp.noun}",
                onClick = { open = sp.label.takeIf { it != open } }
            )
            if (open == sp.label) ShareBar(sp.label, sp.rows, ::nokText, pad, min = 1)
        }
    }
}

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
            StatTile("Tax estimate", nokText(tax.taxNok), note = tax.note.ifEmpty { null })
        }
        SectionHeader("Gain per holding")
        Column(Modifier.padding(horizontal = Tokens.listPad)) {
            BarChart(
                gains.map { BarRow(it.symbol.ifEmpty { it.name }, it.symbol.ifEmpty { it.name }, it.gainNok) },
                ::nokText,
                "Gain per holding in NOK"
            )
        }
    }
}
