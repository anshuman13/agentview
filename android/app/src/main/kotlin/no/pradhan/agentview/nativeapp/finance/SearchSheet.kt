package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.workspace.Hint

// GET /api/finance/search?q=: IB contracts on the mini; POST /api/finance/watchlist or /api/finance/open takes one back.
@Serializable
data class SearchHit(
    val symbol: String,
    val conid: Long,
    val exchange: String = "",
    val secType: String = "",
    val name: String = "",
    val currency: String = ""
)

// GET /api/finance/opened: the last instruments opened from search, newest first.
@Serializable
data class Opened(
    val key: String,
    val conid: Long = 0,
    val secType: String = "",
    val name: String? = null,
    val exchange: String? = null
)

fun parseOpened(body: String): List<Opened> = protocolJson.decodeFromString(ListSerializer(Opened.serializer()), body)

private fun hitMeta(vararg parts: String?) = parts.filter { !it.isNullOrEmpty() }.joinToString(" · ")

@Composable
private fun busy(text: String): @Composable RowScope.() -> Unit = {
    Text(text, style = Type.caption, color = av.fgMuted)
}

// The search box and its IB matches: one search_contracts query on the mini per Search press (up to 2 minutes).
@Composable
private fun HitSearch(
    hub: Hub,
    title: String,
    label: String,
    onClose: () -> Unit,
    hit: @Composable (SearchHit) -> Unit,
    idle: @Composable () -> Unit = {
    }
) {
    var text by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<SearchHit>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val search = {
        val q = text.trim()
        if (q.isNotEmpty() && !searching) {
            searching = true
            error = ""
            scope.launch {
                runCatching {
                    protocolJson.decodeFromString(
                        ListSerializer(SearchHit.serializer()),
                        hub.api.get("/api/finance/search?q=${enc(q)}", slow = true)
                    )
                }
                    .fold({ hits = it }, {
                        hits = null
                        error = it.message ?: "Search failed"
                    })
                searching = false
            }
        }
    }
    Sheet(onClose, title, padded = false) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SearchField(text, { text = it }, label, Modifier.weight(1f))
            Button(if (searching) "Searching…" else "Search", {
                search()
            }, Modifier.padding(end = Tokens.listPad), size = ButtonSize.Sm, enabled = text.isNotBlank() && !searching)
        }
        when {
            searching -> Hint("Searching IB, this can take a minute")
            error.isNotEmpty() -> Hint(error, av.err)
            hits?.isEmpty() == true -> Hint("No matches")
            hits != null -> hits?.forEach { hit(it) }
            else -> idle()
        }
    }
}

// Finance header search: a tapped match opens its detail page while the server backfills it; the last 10 opened sit under the box.
@Composable
fun SearchSheet(hub: Hub, onClose: () -> Unit, onOpen: (String) -> Unit) {
    var opened by remember { mutableStateOf<List<Opened>>(emptyList()) }
    var opening by remember { mutableStateOf<Long?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        opened = runCatching { parseOpened(hub.api.get("/api/finance/opened")) }.getOrDefault(emptyList())
    }
    val go = { key: String ->
        onClose()
        onOpen(key)
    }
    val open = { h: SearchHit ->
        if (hub.readOnly) {
            hub.notice.value = READ_ONLY_SENT
        } else if (opening == null) {
            opening = h.conid
            scope.launch {
                runCatching {
                    hub.api.post(
                        "/api/finance/open",
                        protocolJson.encodeToString(SearchHit.serializer(), h)
                    )
                }
                    .mapCatching {
                        protocolJson.parseToJsonElement(it).jsonObject["key"]?.jsonPrimitive?.contentOrNull ?: error("No key in the reply")
                    }
                    .fold({ go(it) }, { hub.notice.value = "Could not open ${h.symbol}: ${it.message}" })
                opening = null
            }
        }
    }
    HitSearch(
        hub,
        "Search",
        "Stock, ETF or index",
        onClose,
        hit = { h ->
            ListRow(
                "${h.symbol} ${h.name}".trim(),
                hitMeta(h.exchange, h.secType),
                lines = 1,
                state = if (opening == h.conid) busy("Opening…") else null,
                onClick = if (opening != null) null else { { open(h) } },
            )
        },
    ) {
        if (opened.isNotEmpty()) {
            SectionHeader("Opened", opened.size.toString())
            opened.forEach { o ->
                ListRow(
                    "${o.key} ${o.name ?: ""}".trim(),
                    hitMeta(
                        o.exchange,
                        o.secType
                    ),
                    lines = 1,
                    onClick = {
                        go(o.key)
                    }
                )
            }
        }
    }
}

// The Watchlist view's Add symbol: a tapped match goes on the watchlist, which starts its backfill.
@Composable
internal fun AddSymbolSheet(hub: Hub, held: List<String>, onClose: () -> Unit, onAdded: () -> Unit) {
    var adding by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val add = { h: SearchHit ->
        if (hub.readOnly) {
            hub.notice.value = READ_ONLY_SENT
        } else if (adding == null) {
            adding = h.symbol
            scope.launch {
                runCatching {
                    hub.api.post(
                        "/api/finance/watchlist",
                        protocolJson.encodeToString(SearchHit.serializer(), h)
                    )
                }.fold(
                    { body ->
                        val added = runCatching {
                            protocolJson.parseToJsonElement(body).jsonObject["added"]?.jsonArray?.isNotEmpty() == true
                        }.getOrDefault(false)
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
    HitSearch(hub, "Add symbol", "Symbol or company", onClose, hit = { h ->
        val on = h.symbol in held
        ListRow(
            "${h.symbol} ${h.name}".trim(),
            hitMeta(h.exchange, h.secType),
            lines = 1,
            muted = on,
            state = when {
                on -> busy("On watchlist")
                adding == h.symbol -> busy("Adding…")
                else -> null
            },
            onClick = if (on || adding != null) null else { { add(h) } },
        )
    })
}

// A stock opened from search or the Markets page goes on the watchlist with its stored closes.
suspend fun addToWatchlist(hub: Hub, e: WatchEntry): String {
    val conid = e.conid ?: return "Could not add ${e.symbol}: no IB contract"
    val hit = SearchHit(e.symbol, conid, e.exchange, e.secType, e.name, e.currency)
    return runCatching {
        hub.api.post(
            "/api/finance/watchlist",
            protocolJson.encodeToString(SearchHit.serializer(), hit)
        )
    }
        .fold({ "Added ${e.symbol} to the watchlist" }, { "Could not add ${e.symbol}: ${it.message}" })
}
