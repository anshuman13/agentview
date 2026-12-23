package no.pradhan.agentview.nativeapp.finance.markets

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.NotUpdated
import no.pradhan.agentview.nativeapp.finance.PriceRow
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.finance.finance
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.av

// The whole watchlist on its own page: sort it, add to it and, from a row's menu, remove from it.
private val SORT_LABEL =
    mapOf("symbol" to "Symbol", "price" to "Price", "day" to "Day", "ytd" to "YTD", "fromHigh" to "From high")
private const val HELD_NOTE = "Held in your portfolio"

internal fun watchLine(r: WatchRow): String {
    val last = r.last?.let(::priceNumber) ?: "No price yet"
    return if (r.name.isEmpty()) last else "${r.symbol} · $last"
}

@Composable
internal fun WatchlistPage(
    hub: Hub,
    load: Loaded<MarketData>,
    mine: Boolean,
    acts: MarketActs,
    onBack: () -> Unit
) {
    var adding by remember { mutableStateOf(false) }
    val remove = rememberRemove(hub, acts.onRetry)
    val market = load.data
    Column(Modifier.fillMaxSize()) {
        PageHeader(FinancePage.Watchlist.title, onBack, subtitle = market?.let(::quotesLine)) {
            if (market != null) IconBtn("add", "Add symbol", { adding = true })
        }
        PageBody {
            when {
                market == null -> Waiting("your watchlist", load.error, acts.onRetry)
                market.watchlist.isEmpty() -> EmptyState("No symbols yet", small = false, action = {
                    Button("Add symbol", { adding = true })
                })
                else -> WatchList(market, load.error.isNotEmpty(), acts) { watchMenu(it, mine, remove) }
            }
        }
        if (adding && market != null) {
            AddSymbolSheet(hub, market.watchlist.map { it.symbol }, { adding = false }, acts.onRetry)
        }
    }
}

@Composable
private fun WatchList(
    market: MarketData,
    old: Boolean,
    acts: MarketActs,
    menuOf: (WatchRow) -> @Composable ColumnScope.(dismiss: () -> Unit) -> Unit
) {
    var sort by rememberSaveable { mutableStateOf(WATCH_SORTS[0]) }
    LazyColumn(Modifier.fillMaxSize()) {
        if (old) item(key = "old") { NotUpdated(acts.onRetry) }
        item(key = "sorts") {
            ChipRow { WATCH_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { sort = s }, on = s == sort) } }
        }
        items(watchRows(market, sort), key = { "watch:${it.symbol}" }) { r ->
            PriceRow(r.name.ifEmpty { r.symbol }, watchLine(r), r.dayPct, menuOf(r)) { acts.onOpen(r.symbol) }
        }
    }
}

private fun quotesLine(market: MarketData): (@Composable () -> Unit)? {
    val q = quotesAsOf(market) ?: return null
    return { SlotText("Quotes as of ${marketsTime(q.at)}, ${q.session}", color = av.fgMuted) }
}

// A holding is always on the list, and the menu only says so while your portfolio may be seen.
private fun watchMenu(
    r: WatchRow,
    mine: Boolean,
    onRemove: (WatchRow) -> Unit
): @Composable ColumnScope.(dismiss: () -> Unit) -> Unit = { close ->
    val held = r.source == "holding"
    if (r.ytdPct != null) MenuLabel("YTD ${percent(r.ytdPct)}")
    if (r.fromHighPct != null) MenuLabel("${percent(r.fromHighPct)} from high")
    if (held && mine) MenuLabel(HELD_NOTE)
    MenuItem("Remove", "trash", {
        close()
        onRemove(r)
    }, danger = true, enabled = !held)
}

@Composable
private fun rememberRemove(hub: Hub, onChange: () -> Unit): (WatchRow) -> Unit {
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    return { r ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
        } else if (!busy) {
            busy = true
            scope.launch {
                hub.notify(
                    hub.finance.unwatch(r.symbol)
                        .fold({ "Removed ${r.symbol}" }, { "Could not remove ${r.symbol}: ${it.message}" })
                )
                busy = false
                onChange()
            }
        }
    }
}
