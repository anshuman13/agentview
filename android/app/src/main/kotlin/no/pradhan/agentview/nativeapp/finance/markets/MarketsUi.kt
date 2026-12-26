package no.pradhan.agentview.nativeapp.finance.markets

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SettingsRow
import io.github.anshuman13.tilework.Tokens
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.PriceRow
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.ui.GROUP_ROWS
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.itemGroup
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SMALL_PRICE = 10
private const val SMALL_PRICE_DECIMALS = 4
private const val WATCH_ROWS = 5
private const val INDEXES = "Indexes"
private const val MACRO = "Macro"

// The Markets tab: the first rows of your watchlist, the first index of each region, three macro numbers, and a row
// for each list of stocks. The pages behind them are in WatchlistUi.kt and MarketPages.kt.
private val NB = Locale.forLanguageTag("nb-NO")
private fun fixed(n: Double, d: Int) = NumberFormat.getNumberInstance(NB).apply {
    minimumFractionDigits = d
    maximumFractionDigits = d
}.format(n)
internal fun priceNumber(n: Double): String = fixed(n, if (Math.abs(n) < SMALL_PRICE) SMALL_PRICE_DECIMALS else 2)
internal fun percent(n: Double?): String = if (n == null) "-" else "${if (n > 0) "+" else ""}${fixed(n, 2)}%"
internal fun lastPrice(r: WorldRow): String =
    r.last?.let { if (r.kind == "rate") "${fixed(it, 2)}%" else priceNumber(it) } ?: "-"
internal fun marketsTime(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

// What a tap on the markets does. onHint shows a short notice, such as why a number is missing.
internal class MarketActs(
    val onOpen: (String) -> Unit,
    val onPage: (FinancePage) -> Unit,
    val onHint: (String) -> Unit,
    val onRetry: () -> Unit
)

@Composable
internal fun MarketsTab(world: Loaded<WorldView>, market: Loaded<MarketData>, acts: MarketActs) {
    var opened by rememberSaveable { mutableStateOf(emptyList<String>()) }
    LazyColumn(Modifier.fillMaxSize()) {
        if (world.data == null && market.data == null) {
            val error = if (world.busy || market.busy) "" else world.error.ifEmpty { market.error }
            item(key = "wait") { Waiting("the markets", error, acts.onRetry) }
            return@LazyColumn
        }
        market.data?.let { watchGroup(it, acts) }
        world.data?.let { w ->
            indexGroup(w.regions, INDEXES in opened, { opened = opened + INDEXES }, acts)
            macroGroup(w.macro.rows, MACRO in opened, { opened = opened + MACRO }, acts)
            stockPages(w, acts)
        }
        val troubles = marketTroubles(world, market)
        if (troubles.isNotEmpty()) {
            item(key = "troubles") {
                MoreRow(
                    "Some prices are not updated",
                    { acts.onHint(troubles.joinToString("\n")) },
                    start = Tokens.listPad
                )
            }
        }
    }
}

private fun LazyListScope.watchGroup(market: MarketData, acts: MarketActs) {
    val rows = watchRows(market, WATCH_SORTS[0])
    item(key = "watch") { SectionHeader("Watchlist") }
    items(rows.take(WATCH_ROWS), key = { "watch:${it.symbol}" }) { r ->
        PriceRow(r.name.ifEmpty { r.symbol }, watchLine(r), r.dayPct) { acts.onOpen(r.symbol) }
    }
    val more = when {
        rows.isEmpty() -> "Add a symbol"
        rows.size > WATCH_ROWS -> "Show all ${rows.size}"
        else -> "Edit watchlist"
    }
    item(key = "watch-more") { MoreRow(more, { acts.onPage(FinancePage.Watchlist) }, start = Tokens.listPad) }
}

private fun LazyListScope.indexGroup(
    regions: List<WorldSection>,
    open: Boolean,
    onMore: () -> Unit,
    acts: MarketActs
) = itemGroup(
    INDEXES,
    indexRows(regions),
    { "index:${it.key}" },
    open,
    onMore,
    limit = maxOf(GROUP_ROWS, regions.count { r -> r.rows.any(::hasPrice) }),
    start = Tokens.listPad
) { r -> PriceRow(r.name, indexLine(r), r.changes.day.takeIf { hasPrice(r) }) { acts.onOpen(r.key) } }

private fun indexLine(r: WorldRow): String =
    if (hasPrice(r)) listOf(lastPrice(r), priceTags(r)).filter { it.isNotEmpty() }.joinToString(" · ") else noPrice(r)

private fun LazyListScope.macroGroup(rows: List<WorldRow>, open: Boolean, onMore: () -> Unit, acts: MarketActs) =
    itemGroup(
        MACRO,
        pricedFirst(rows),
        { "macro:${it.key}" },
        open,
        onMore,
        start = Tokens.listPad
    ) { r ->
        SettingsRow(
            r.name,
            value = if (hasPrice(r)) lastPrice(r) else "No data",
            onClick = { acts.onOpen(r.key) }
        )
    }

private fun LazyListScope.stockPages(world: WorldView, acts: MarketActs) {
    val pages = listOf(FinancePage.Companies, FinancePage.Movers, FinancePage.Sectors)
        .filter { world.section(it).rows.isNotEmpty() }
    if (pages.isEmpty()) return
    item(key = "stocks") { SectionHeader("Stocks") }
    items(pages, key = { it.name }) { p -> SettingsRow(p.title, value = "", onClick = { acts.onPage(p) }) }
}
