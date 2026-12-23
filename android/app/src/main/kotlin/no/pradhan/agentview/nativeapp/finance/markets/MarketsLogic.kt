package no.pradhan.agentview.nativeapp.finance.markets

import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.syncErrorHint
import no.pradhan.agentview.nativeapp.ui.Loaded

// Which rows the phone's Markets tab shows first, and what it says about one without a number.

internal fun hasPrice(r: WorldRow): Boolean = r.status == "ok" && r.last != null

internal fun noPrice(r: WorldRow): String = noDataText(r.status, r.reason)

// Where a price is from when it is not the instrument's own from today: a fund that stands in for it, an older quote.
internal fun priceTags(r: WorldRow): String =
    listOfNotNull(r.via, r.label, r.day?.takeIf { r.stale }?.let { "quote from $it" })
        .filter { it.isNotEmpty() }.joinToString(" · ")

internal fun pricedFirst(rows: List<WorldRow>): List<WorldRow> = rows.sortedBy { !hasPrice(it) }.distinctBy { it.key }

// The first index of each region, so the first rows go around the world, then the others by region. One without a price
// comes last, so it never takes the place of one that has it.
internal fun indexRows(regions: List<WorldSection>): List<WorldRow> {
    val priced = regions.map { it.rows.filter(::hasPrice) }
    val firsts = priced.mapNotNull { it.firstOrNull() }
    return pricedFirst(firsts + priced.flatMap { it.drop(1) } + regions.flatMap { it.rows })
}

// The movers are picked from the biggest companies, so they are as old as those.
internal fun WorldView.section(page: FinancePage): WorldSection =
    if (page == FinancePage.Sectors) sectors else companies

// Why some numbers of the markets are old or missing, each reason once.
internal fun marketTroubles(world: Loaded<WorldView>, market: Loaded<MarketData>): List<String> {
    val sections = world.data?.let { listOf(it.macro) + it.regions + it.companies + it.sectors }.orEmpty()
    val errors = sections.map { it.error } + market.data?.sync?.lastError?.message + world.error + market.error
    return errors.mapNotNull { it?.ifEmpty { null } }.distinct()
        .map { listOf(it, syncErrorHint(it)).filter(String::isNotEmpty).joinToString(". ") }
}
