package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.markets.Opened
import no.pradhan.agentview.nativeapp.finance.markets.OptionSnap
import no.pradhan.agentview.nativeapp.finance.markets.SearchHit
import no.pradhan.agentview.nativeapp.finance.markets.parseInstrument
import no.pradhan.agentview.nativeapp.finance.markets.parseMarket
import no.pradhan.agentview.nativeapp.finance.markets.parseOpened
import no.pradhan.agentview.nativeapp.finance.markets.parseStock
import no.pradhan.agentview.nativeapp.finance.markets.parseWorld
import no.pradhan.agentview.nativeapp.finance.personal.parsePersonal
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

@Serializable
private data class OptionsReply(val options: OptionSnap? = null)

/** The /api/finance routes of the hub. Reads throw for rememberLoad; writes return a Result for the caller's notice. */
internal class FinanceApi(private val api: Api) {
    suspend fun summary() = parseFinance(api.get("/api/finance"))
    suspend fun market() = parseMarket(api.get("/api/finance/market"))
    suspend fun world() = parseWorld(api.get("/api/finance/world"))
    suspend fun personal() = parsePersonal(api.get("/api/finance/personal"))
    suspend fun instrument(key: String) = parseInstrument(api.get("/api/finance/instrument?key=${enc(key)}"))
    suspend fun stock(symbol: String) = parseStock(api.get("/api/finance/stock?symbol=${enc(symbol)}"))

    suspend fun opened(): List<Opened> =
        attempt { parseOpened(api.get("/api/finance/opened")) }.getOrDefault(emptyList())

    suspend fun search(q: String): Result<List<SearchHit>> = attempt {
        protocolJson.decodeFromString(
            ListSerializer(SearchHit.serializer()),
            api.get("/api/finance/search?q=${enc(q)}", slow = true)
        )
    }

    /** Syncs the statements (or only the market data) and returns the hub's message. */
    suspend fun sync(markets: Boolean): Result<String> = attempt {
        messageOf(api.post(if (markets) "/api/finance/sync?view=markets" else "/api/finance/sync", "{}"))
    }

    suspend fun upload(name: String, csv: ByteArray): Result<String> = attempt {
        messageOf(api.postBytes("/api/finance/upload?name=${enc(name)}", "text/csv", csv, slow = true))
    }

    suspend fun savePersonal(change: JsonObject): Result<String> = attempt {
        api.post("/api/finance/personal", change.toString())
    }

    suspend fun options(symbol: String): Result<OptionSnap?> = attempt {
        protocolJson.decodeFromString(
            OptionsReply.serializer(),
            api.post("/api/finance/options?symbol=${enc(symbol)}", "{}", slow = true)
        ).options
    }

    suspend fun open(hit: SearchHit): Result<String> = attempt {
        val body = api.post("/api/finance/open", protocolJson.encodeToString(SearchHit.serializer(), hit))
        val key = protocolJson.parseToJsonElement(body).jsonObject["key"]?.jsonPrimitive?.contentOrNull
        key ?: error("No key in the reply")
    }

    suspend fun watch(hit: SearchHit): Result<Boolean> = attempt {
        val body = api.post("/api/finance/watchlist", protocolJson.encodeToString(SearchHit.serializer(), hit))
        runCatching {
            protocolJson.parseToJsonElement(body).jsonObject["added"]?.jsonArray?.isNotEmpty() == true
        }.getOrDefault(false)
    }

    suspend fun unwatch(symbol: String): Result<String> = attempt {
        api.delete("/api/finance/watchlist?symbol=${enc(symbol)}")
    }
}

internal val Hub.finance get() = FinanceApi(api)

private fun messageOf(body: String) = runCatching {
    protocolJson.parseToJsonElement(body).jsonObject["message"]?.jsonPrimitive?.contentOrNull
}.getOrNull() ?: ""
