package no.pradhan.agentview.nativeapp.finance

import no.pradhan.agentview.nativeapp.ui.TabItem

// Finance's tabs in order; the first is the default.
internal const val OVERVIEW = "overview"
internal const val PORTFOLIO = "portfolio"
internal const val MARKETS = "markets"
internal val FINANCE_TABS =
    listOf(TabItem(OVERVIEW, "Overview"), TabItem(PORTFOLIO, "Portfolio"), TabItem(MARKETS, "Markets"))

// The tab of a link's view. A link to a view that is part of a tab now opens that tab.
fun financeTab(view: String?): String? = when (view) {
    "personal" -> OVERVIEW
    "watchlist" -> MARKETS
    else -> view?.takeIf { v -> FINANCE_TABS.any { it.id == v } }
}

internal enum class FinanceArea { Money, Portfolio, Markets }

// The pages that open over the tabs. One that is mine holds amounts, so it is not there while they are hidden.
internal enum class FinancePage(
    val title: String,
    val area: FinanceArea,
    val mine: Boolean = area != FinanceArea.Markets
) {
    Home("Home", FinanceArea.Money),
    Cash("Cash", FinanceArea.Money),
    Pension("Pension", FinanceArea.Money),
    Month("This month", FinanceArea.Money),
    Pay("Pay", FinanceArea.Money),
    Accounts("Accounts", FinanceArea.Portfolio, mine = false),
    Holdings("Holdings", FinanceArea.Portfolio),
    Transactions("Transactions", FinanceArea.Portfolio),
    Dividends("Dividends and fees", FinanceArea.Portfolio),
    Watchlist("Watchlist", FinanceArea.Markets),
    Companies("Biggest companies", FinanceArea.Markets),
    Movers("Movers", FinanceArea.Markets),
    Sectors("US sectors", FinanceArea.Markets);

    // Where Back goes; null is the tab.
    val up: FinancePage? get() = if (this == Pay) Month else null
}
