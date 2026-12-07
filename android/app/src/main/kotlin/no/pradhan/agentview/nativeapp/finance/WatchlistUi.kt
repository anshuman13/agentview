package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sparkline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import java.text.NumberFormat
import java.util.Locale

private const val PRICE_W_STEPS = 21

// Watchlist (web/src/finance/Watchlist.tsx): Finance's Watchlist view with sort chips, remove and the add-symbol sheet.
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private val NUM = NumberFormat.getNumberInstance(Locale.forLanguageTag("nb-NO")).apply {
    minimumFractionDigits = 2
    maximumFractionDigits = 2
}
private fun num(n: Double): String = NUM.format(n)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private val SORT_LABEL =
    mapOf("symbol" to "Symbol", "price" to "Price", "day" to "Day", "ytd" to "YTD", "fromHigh" to "From high")
const val HELD_NOTE = "Held in your portfolio"

// Fixed price column, so the sparklines line up when a row has no day change.
private val PRICE_W = Tokens.sp2 * PRICE_W_STEPS

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

@Composable
private fun WatchItem(
    market: MarketData,
    r: WatchRow,
    today: String,
    onOpen: (String) -> Unit,
    onRemove: ((WatchRow) -> Unit)?
) {
    val meta = listOfNotNull(
        r.name.takeIf { it.isNotEmpty() && it != r.symbol },
        r.ytdPct?.let { "YTD ${sign(it)}%" },
    ).joinToString(" · ")
    ListRow(
        r.symbol,
        meta.ifEmpty { null },
        fitState = true,
        menu = factsMenu(r.fromHighPct?.let { "${sign(it)}% from high" }),
        state = {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                sparkline(market.closes[r.symbol].orEmpty(), today).let { Sparkline(it.closes, it.up) }
                Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                    Text(r.last?.let(::num) ?: "-", style = Type.subheadline.merge(tnum), color = av.fg)
                    Text(
                        r.dayAbs?.let { d ->
                            sign(d) + (
                                r.dayPct?.let {
                                    " ${sign(it)}%"
                                } ?: ""
                                )
                        } ?: "-",
                        style = Type.caption.merge(tnum),
                        color = tone(r.dayAbs)
                    )
                }
            }
        },
        trailing = onRemove?.let { remove ->
            {
                val held = r.source == "holding"
                IconBtn("trash", if (held) HELD_NOTE else "Remove ${r.symbol}", { remove(r) }, enabled = !held)
            }
        },
        onClick = { onOpen(r.symbol) },
    )
}

private fun asOfTime(t: Long) = java.time.Instant.ofEpochMilli(
    t
).atZone(
    java.time.ZoneId.systemDefault()
).format(java.time.format.DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

@Composable
private fun QuotesAsOfLine(market: MarketData) {
    quotesAsOf(market)?.let {
        Text(
            "Quotes as of ${asOfTime(it.at)}, ${it.session}",
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
            style = Type.footnote,
            color = av.fgMuted
        )
    }
}

// Finance's Watchlist view: sort chips, remove on symbols you added, Add symbol on the section header.
@Composable
fun WatchlistView(
    hub: Hub,
    market: MarketData?,
    error: String,
    mine: Boolean,
    onChanged: () -> Unit,
    onOpen: (String) -> Unit
) {
    var sort by rememberSaveable { mutableStateOf("symbol") }
    var adding by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val remove = { r: WatchRow ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
        } else if (busy == null) {
            busy = r.symbol
            scope.launch {
                hub.notify(
                    hub.finance.unwatch(r.symbol)
                        .fold({ "Removed ${r.symbol}" }, { "Could not remove ${r.symbol}: ${it.message}" })
                )
                busy = null
                onChanged()
            }
        }
    }
    LazyColumn(Modifier.fillMaxSize()) {
        item { ErrorHint(error) }
        if (market == null) { if (error.isEmpty()) item { Loading("Loading watchlist…") } } else {
            val rows = watchRows(market, sort)
            val today = localDay(System.currentTimeMillis())
            item(key = "watch-h") {
                SectionHeader("Watchlist", rows.size.toString(), action = {
                    Button("Add symbol", { adding = true }, size = ButtonSize.Sm, icon = "add")
                })
            }
            item(key = "asof") { QuotesAsOfLine(market) }
            item(key = "sorts") {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(
                        rememberScrollState()
                    ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                ) {
                    WATCH_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { sort = s }, on = s == sort) }
                }
            }
            if (rows.isEmpty()) {
                item(key = "none") { Hint("No symbols on the watchlist") }
            } else {
                lazyGroup(rows, {
                    "watch:${it.symbol}"
                }) { r -> WatchItem(market, r, today, onOpen, remove.takeIf { mine || r.source != "holding" }) }
            }
        }
    }
    if (adding && market != null) AddSymbolSheet(hub, market.watchlist.map { it.symbol }, { adding = false }, onChanged)
}
