package no.pradhan.agentview.nativeapp.finance.personal

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import no.pradhan.agentview.nativeapp.finance.Account
import no.pradhan.agentview.nativeapp.finance.Amount
import no.pradhan.agentview.nativeapp.finance.BigNumber
import no.pradhan.agentview.nativeapp.finance.Dots
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.HiddenNumber
import no.pradhan.agentview.nativeapp.finance.NotUpdated
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.finance.dayText
import no.pradhan.agentview.nativeapp.finance.kroner
import no.pradhan.agentview.nativeapp.finance.localDay
import no.pradhan.agentview.nativeapp.ui.BarPart
import no.pradhan.agentview.nativeapp.ui.ChartEmpty
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PartBar
import no.pradhan.agentview.nativeapp.ui.Swatch
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.stateLine

private const val MONTH = "This month"

// The number, the line and the parts are as far apart as groups are: sp10, of which the number has sp4 below it.
private val CHART_ROOM = Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp6)
private val BAR_ROOM = Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp10, bottom = Tokens.sp2)

// Where a tap on Overview leads.
internal class OverviewLinks(val onPage: (FinancePage) -> Unit, val onPortfolio: () -> Unit, val onRetry: () -> Unit)

// Your money first: what you own in total and how it moved, its four parts, and what is left over this month.
internal fun LazyListScope.overview(
    load: Loaded<PersonalPage?>,
    accounts: List<Account>,
    today: String,
    links: OverviewLinks
) {
    val page = load.data
    if (page == null) {
        item(key = "wait") { Waiting("your money", load.error, links.onRetry) }
        return
    }
    if (load.error.isNotEmpty()) item(key = "old") { NotUpdated(links.onRetry) }
    item(key = "worth") { WorthOverTime(page, today) }
    val shares = worthShares(page)
    if (shares.isNotEmpty()) {
        item(key = "bar") { PartBar(shares.map { (p, share) -> BarPart(chartColor(p.hue), share) }, BAR_ROOM) }
    }
    val failed = failedSync(accounts)
    items(WorthPart.entries, key = { it.name }) { p ->
        PartRow(
            p,
            if (p == WorthPart.Investments && failed != null) failedLine(failed, today) else null,
            { p.page?.let(links.onPage) ?: links.onPortfolio() }
        ) { Amount(p.value(page)?.let(::kroner)) }
    }
    item(key = "month") { GroupHeading(MONTH) }
    item(key = "left") {
        LeftOver({ links.onPage(FinancePage.Month) }) { Amount(budgetSummary(page.data).surplus?.let(::kroner)) }
    }
}

// The same page while amounts are hidden. It is given no data, so there is nothing it could show or read out.
internal fun LazyListScope.hiddenOverview(onShow: () -> Unit) {
    item(key = "worth") { HiddenNumber(onShow) }
    item(key = "bar") { PartBar(listOf(BarPart(av.chartGrid, 1f)), BAR_ROOM) }
    items(WorthPart.entries, key = { it.name }) { p -> PartRow(p) { Dots() } }
    item(key = "month") { GroupHeading(MONTH) }
    item(key = "left") { LeftOver { Dots() } }
}

@Composable
private fun WorthOverTime(page: PersonalPage, today: String) {
    val total = netWorth(page.data, page.investments).total
    val line = remember(page, today) { worthLine(page.data.snapshots, total, today) }
    Column {
        BigNumber(kroner(total), changeSince(line, today), lineChange(line))
        Column(CHART_ROOM) {
            if (line.size > 1) {
                LineChart(
                    listOf(ChartSeries("worth", color = chartColor(0), points = line)),
                    ::kroner,
                    "Net worth in NOK"
                )
            } else {
                ChartEmpty(text = "The line starts tomorrow")
            }
        }
    }
}

@Composable
private fun PartRow(
    part: WorthPart,
    line: AnnotatedString? = null,
    onClick: (() -> Unit)? = null,
    value: @Composable () -> Unit
) = ListRow(
    part.title,
    line,
    leading = { Swatch(chartColor(part.hue)) },
    leadMin = Tokens.sp4,
    state = { value() },
    fitState = true,
    onClick = onClick
)

@Composable
private fun LeftOver(onClick: (() -> Unit)? = null, value: @Composable () -> Unit) =
    ListRow("Left over", state = { value() }, fitState = true, onClick = onClick)

// The number is still there but old: from when it is.
@Composable
private fun failedLine(account: Account, today: String): AnnotatedString {
    val from = account.updatedAt.takeIf { it > 0 }?.let { "from ${dayText(localDay(it), today)}" }
    return stateLine("Sync failed", av.err, from)
}
