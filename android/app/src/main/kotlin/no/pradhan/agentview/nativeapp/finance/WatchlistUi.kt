package no.pradhan.agentview.nativeapp.finance

import androidx.activity.compose.BackHandler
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.TextStyle
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody

// Watchlist (web/src/finance/Watchlist.tsx): the Finance page's section with the first rows, and the full screen with sort chips, remove and the add-symbol sheet.
private const val TOP = 5
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private val NUM = NumberFormat.getNumberInstance(Locale.forLanguageTag("nb-NO")).apply { minimumFractionDigits = 2; maximumFractionDigits = 2 }
private fun num(n: Double): String = NUM.format(n)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private val SORT_LABEL = mapOf("symbol" to "Symbol", "price" to "Price", "day" to "Day", "ytd" to "YTD", "fromHigh" to "From high")
const val HELD_NOTE = "Held in your portfolio"

// Fixed price column, so the sparklines line up when a row has no day change.
private val PRICE_W = 84.dp

// GET /api/finance/search?q=: IB contracts on the mini; POST /api/finance/watchlist takes one back.
@Serializable
data class SearchHit(val symbol: String, val conid: Long, val exchange: String = "", val secType: String = "", val name: String = "", val currency: String = "")

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg; n > 0 -> av.gain; else -> av.loss }

@Composable
private fun WatchItem(market: MarketData, r: WatchRow, today: String, onOpen: (String) -> Unit, onRemove: ((WatchRow) -> Unit)?) {
    val meta = listOfNotNull(
        r.name.takeIf { it.isNotEmpty() && it != r.symbol },
        r.ytdPct?.let { "YTD ${sign(it)}%" },
        r.fromHighPct?.let { "${sign(it)}% from high" },
    ).joinToString(" · ")
    ListRow(
        r.symbol, meta.ifEmpty { null }, fitState = true,
        state = {
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
                SparkChart(sparkline(market.closes[r.symbol].orEmpty(), today))
                Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                    Text(r.last?.let(::num) ?: "-", style = Type.subheadline.merge(tnum), color = av.fg)
                    Text(r.dayAbs?.let { d -> sign(d) + (r.dayPct?.let { " ${sign(it)}%" } ?: "") } ?: "-", style = Type.caption.merge(tnum), color = tone(r.dayAbs))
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

private fun asOfTime(t: Long) = java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

@Composable
private fun QuotesAsOfLine(market: MarketData) {
    quotesAsOf(market)?.let { Text("Quotes as of ${asOfTime(it.at)}, ${it.session}", Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), style = Type.footnote, color = av.fgMuted) }
}

// The Finance page's Watchlist section: the first rows by symbol and Show all; nothing while the watchlist is empty.
fun androidx.compose.foundation.lazy.LazyListScope.watchlistSection(market: MarketData?, onOpen: (String) -> Unit, onShowAll: () -> Unit) {
    if (market == null || market.watchlist.isEmpty()) return
    val rows = watchRows(market, "symbol")
    val today = localDay(System.currentTimeMillis())
    item(key = "watch-h") { SectionHeader("Watchlist", rows.size.toString(), action = { Button("Show all", onShowAll, size = ButtonSize.Sm) }) }
    item(key = "watch-asof") { QuotesAsOfLine(market) }
    lazyGroup(rows.take(TOP), { "watch:${it.symbol}" }) { r -> WatchItem(market, r, today, onOpen, null) }
}

// The full Watchlist screen: sort chips, remove on symbols you added, Add symbol in the header.
@Composable
fun WatchlistScreen(hub: Hub, market: MarketData?, error: String, mine: Boolean, onBack: () -> Unit, onChanged: () -> Unit, onOpen: (String) -> Unit) {
    BackHandler(onBack = onBack)
    var sort by rememberSaveable { mutableStateOf("symbol") }
    var adding by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val remove = { r: WatchRow ->
        if (hub.readOnly) hub.notice.value = READ_ONLY_SENT
        else if (busy == null) {
            busy = r.symbol
            scope.launch {
                hub.notice.value = runCatching { hub.api.delete("/api/finance/watchlist?symbol=${enc(r.symbol)}") }
                    .fold({ "Removed ${r.symbol}" }, { "Could not remove ${r.symbol}: ${it.message}" })
                busy = null
                onChanged()
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Watchlist", onBack) {
            if (market != null) Button("Add symbol", { adding = true }, Modifier.padding(end = Tokens.listPad - Tokens.sp2), size = ButtonSize.Sm, icon = "add")
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(error) }
                if (market == null) { if (error.isEmpty()) item { Loading("Loading watchlist…") } }
                else {
                    val rows = watchRows(market, sort)
                    val today = localDay(System.currentTimeMillis())
                    item(key = "asof") { QuotesAsOfLine(market) }
                    item(key = "sorts") {
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                            WATCH_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { sort = s }, on = s == sort) }
                        }
                    }
                    if (rows.isEmpty()) item(key = "none") { Hint("No symbols on the watchlist") }
                    else lazyGroup(rows, { "watch:${it.symbol}" }) { r -> WatchItem(market, r, today, onOpen, remove.takeIf { mine || r.source != "holding" }) }
                }
            }
        }
    }
    if (adding && market != null) AddSymbolSheet(hub, market.watchlist.map { it.symbol }, { adding = false }, onChanged)
}

// Searches IB contracts on the mini (Search, up to 2 minutes) and adds a tapped match, which starts its backfill.
@Composable
private fun AddSymbolSheet(hub: Hub, held: List<String>, onClose: () -> Unit, onAdded: () -> Unit) {
    var text by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<SearchHit>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var adding by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val search = {
        val q = text.trim()
        if (q.isNotEmpty() && !searching) {
            searching = true
            error = ""
            scope.launch {
                runCatching { protocolJson.decodeFromString(ListSerializer(SearchHit.serializer()), hub.api.get("/api/finance/search?q=${enc(q)}", slow = true)) }
                    .fold({ hits = it }, { hits = null; error = it.message ?: "Search failed" })
                searching = false
            }
        }
    }
    val add = { h: SearchHit ->
        if (hub.readOnly) hub.notice.value = READ_ONLY_SENT
        else if (adding == null) {
            adding = h.symbol
            scope.launch {
                runCatching { hub.api.post("/api/finance/watchlist", protocolJson.encodeToString(SearchHit.serializer(), h)) }.fold(
                    { body ->
                        val added = runCatching { protocolJson.parseToJsonElement(body).jsonObject["added"]?.jsonArray?.isNotEmpty() == true }.getOrDefault(false)
                        hub.notice.value = if (added) "Added ${h.symbol}, loading 2 years of prices" else "${h.symbol} is already on the watchlist"
                        onAdded()
                        onClose()
                    },
                    { hub.notice.value = "Could not add ${h.symbol}: ${it.message}" },
                )
                adding = null
            }
        }
    }
    Sheet(onClose, "Add symbol", padded = false) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SearchField(text, { text = it }, "Symbol or company", Modifier.weight(1f))
            Button(if (searching) "Searching…" else "Search", { search() }, Modifier.padding(end = Tokens.listPad), size = ButtonSize.Sm, enabled = text.isNotBlank() && !searching)
        }
        when {
            searching -> Hint("Searching IB, this can take a minute")
            error.isNotEmpty() -> Hint(error, av.err)
            hits?.isEmpty() == true -> Hint("No matches")
            else -> hits?.forEach { h ->
                val on = h.symbol in held
                ListRow(
                    "${h.symbol} ${h.name}".trim(), listOf(h.exchange, h.secType).filter { it.isNotEmpty() }.joinToString(" · "),
                    lines = 1, muted = on,
                    state = when {
                        on -> { { Text("On watchlist", style = Type.caption, color = av.fgMuted) } }
                        adding == h.symbol -> { { Text("Adding…", style = Type.caption, color = av.fgMuted) } }
                        else -> null
                    },
                    onClick = if (on || adding != null) null else { { add(h) } },
                )
            }
        }
    }
}
