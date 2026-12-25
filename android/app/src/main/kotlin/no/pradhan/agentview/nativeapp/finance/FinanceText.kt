package no.pradhan.agentview.nativeapp.finance

import no.pradhan.agentview.nativeapp.app.PageText
import no.pradhan.agentview.nativeapp.app.PageWriter
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.finance.markets.Bar
import no.pradhan.agentview.nativeapp.finance.markets.Changes
import no.pradhan.agentview.nativeapp.finance.markets.InstrumentPage
import no.pradhan.agentview.nativeapp.finance.markets.MarketData
import no.pradhan.agentview.nativeapp.finance.markets.StockPage
import no.pradhan.agentview.nativeapp.finance.markets.WorldSection
import no.pradhan.agentview.nativeapp.finance.markets.WorldView
import no.pradhan.agentview.nativeapp.finance.markets.priceSeries
import no.pradhan.agentview.nativeapp.finance.markets.section

// What a chat reads of Finance. Amounts are hidden again as soon as you leave the page, so yours are never in it.

internal fun financeText(tab: String, page: FinancePage?, market: MarketData?, world: WorldView?): PageText {
    val name = FINANCE_TABS.first { it.id == tab }.label
    return pageText("Finance", if (page == null) name else "$name, ${page.title}") {
        if (page?.area?.let { it != FinanceArea.Markets } ?: (tab != MARKETS)) {
            return@pageText line("Your amounts are not shared from the phone.")
        }
        if (page == null || page == FinancePage.Watchlist) list("Watchlist", market?.let(::watched).orEmpty())
        if (page != null) world?.section(page)?.let { section(page.title, it) }
        if (page != null || world == null) return@pageText
        section("Macro", world.macro)
        world.regions.forEach { section(it.name.orEmpty().ifEmpty { "Indexes" }, it) }
        section("Biggest companies", world.companies)
        section("US sectors", world.sectors)
    }
}

private fun watched(m: MarketData) = m.watchlist.map { e ->
    val q = m.quotes[e.symbol]
    "${e.name.ifEmpty { e.symbol }} (key ${e.symbol}): ${q?.last ?: "no price"} ${e.currency}" +
        q?.dayPct?.let { ", today $it%" }.orEmpty()
}

private fun changed(c: Changes) =
    listOf("today" to c.day, "1M" to c.m1, "this year" to c.ytd, "1Y" to c.y1, "5Y" to c.y5, "10Y" to c.y10)
        .mapNotNull { (k, v) -> v?.let { "$k $it%" } }.joinToString(", ")

private fun PageWriter.section(label: String, s: WorldSection) = list(
    label,
    s.rows.filter { it.status == "ok" }.map {
        "${it.name} (key ${it.key}): ${it.last} ${it.currency}, ${changed(it.changes)}"
    }
)

// How the price went over the period that shows.
private fun PageWriter.period(range: String, bars: List<Bar>, today: String) {
    fact("Period", range)
    val series = priceSeries(bars, range, today)
    val first = series.points.firstOrNull() ?: return
    val last = series.points.last()
    val pct = series.changePct?.let { " ($it%)" }.orEmpty()
    fact("Price", "from ${first.close} on ${first.day} to ${last.close} on ${last.day}$pct")
    fact("Lowest and highest close", "${series.points.minOf { it.close }} and ${series.points.maxOf { it.close }}")
}

internal fun stockText(symbol: String, stock: StockPage?, range: String, today: String) = pageText("Finance", symbol) {
    fact("Open stock", symbol)
    if (stock == null) return@pageText line("Its numbers had not loaded.")
    fact("Name", stock.entry.name)
    fact("Currency", stock.entry.currency)
    period(range, stock.bars, today)
    stock.quote?.let { q ->
        fact("Last", q.last)
        fact("Today in %", q.dayPct)
        fact("This year in %", q.ytdPct)
        fact("52 week high", q.high52)
        fact("52 week low", q.low52)
        fact("Dividend yield in %", q.divYield)
        fact("Implied volatility", q.iv)
        fact("Historical volatility", q.hv)
    }
    stock.earnings?.let { fact("Earnings", listOfNotNull(it.nextDate, it.summary).joinToString(" ")) }
}

internal fun instrumentText(key: String, page: InstrumentPage?, range: String, today: String) =
    pageText("Finance", key) {
        fact("Open instrument", key)
        if (page == null) return@pageText line("Its numbers had not loaded.")
        fact("Name", page.row?.name ?: page.opened?.name)
        fact("Currency", page.row?.currency)
        fact("Last", page.row?.last)
        page.row?.let { fact("Change", changed(it.changes)) }
        period(range, page.bars, today)
    }
