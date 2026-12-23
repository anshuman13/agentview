package no.pradhan.agentview.nativeapp.finance.personal

import no.pradhan.agentview.nativeapp.finance.Account
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.dayText
import no.pradhan.agentview.nativeapp.finance.signedKroner
import no.pradhan.agentview.nativeapp.ui.ChartPoint

// What Overview says about your money, from the data the personal route already sends.

private const val YELLOW = 3

// The four parts of the net worth in their order. hue is the part's chart colour, and page is where a tap goes; the
// investments have their own tab.
internal enum class WorthPart(val title: String, val hue: Int, val page: FinancePage?) {
    Home("Home", 0, FinancePage.Home),
    Cash("Cash", 2, FinancePage.Cash),
    Investments("Investments", 1, null),
    Pension("Pension", YELLOW, FinancePage.Pension);

    // Null when nothing is filled in; the net worth counts that as 0.
    fun value(page: PersonalPage): Double? = when (this) {
        Home -> mortgageSplit(page.data.mortgage).equity
        Cash -> page.data.cash.takeIf { it.isNotEmpty() }?.sumOf { it.balance }
        Investments -> page.investments
        Pension -> page.data.pension.balance
    }
}

// How wide each part is in the bar. A part that is empty or a debt has no place in it.
internal fun worthShares(page: PersonalPage): Map<WorthPart, Float> {
    val values = WorthPart.entries.associateWith { it.value(page) ?: 0.0 }.filterValues { it > 0 }
    val sum = values.values.sum()
    return values.mapValues { (_, v) -> (v / sum).toFloat() }
}

// The net worth per stored day. It ends in total, the number over the line, because today's stored value can be from
// before the last change.
internal fun worthLine(snapshots: List<NetWorthSnapshot>, total: Double, today: String): List<ChartPoint> =
    snapshots.filter { it.day < today }.sortedBy { it.day }.map { ChartPoint(it.day, it.total) } +
        ChartPoint(today, total)

// How far the line went, null while it is one day long and there is nothing to compare with.
internal fun lineChange(line: List<ChartPoint>): Double? =
    if (line.size < 2) null else line.last().value - line.first().value

internal fun changeSince(line: List<ChartPoint>, today: String): String? = lineChange(line)?.let { by ->
    val change = if (Math.round(by) == 0L) "No change" else signedKroner(by)
    "$change since ${dayText(line.first().day, today)}"
}

// The account that is furthest behind because its last sync failed.
internal fun failedSync(accounts: List<Account>): Account? =
    accounts.filter { it.lastError != null }.minByOrNull { it.updatedAt }
