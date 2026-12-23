package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

internal fun infoAsk(cards: List<ItemRow>): String = JsonObject(
    mapOf(
        "cards" to JsonArray(
            cards.map { c ->
                JsonObject(
                    mapOf(
                        "id" to JsonPrimitive(c.id),
                        "chats" to JsonArray(c.chatIds.map(::JsonPrimitive)),
                        "repo" to (c.repo?.let(::JsonPrimitive) ?: JsonNull),
                        "spec" to (c.spec?.let(::JsonPrimitive) ?: JsonNull),
                    )
                )
            }
        )
    )
).toString()

/** The board route of the server: each card's tokens from its linked chats and its spec's task boxes. */
internal class BoardApi(private val api: Api) {
    suspend fun info(ask: String): Result<Map<String, CardInfo>> =
        attempt { parseCardInfo(api.post("/api/board", ask)) }
}

// What the server answers for a card (POST /api/board): its linked chats' tokens and its spec's task boxes.
data class CardInfo(
    val input: Long = 0,
    val output: Long = 0,
    val cacheWrite: Long = 0,
    val cacheRead: Long = 0,
    val done: Int? = null,
    val total: Int? = null,
    val missing: Boolean = false,
) {
    val used get() = input + output + cacheWrite + cacheRead
}

private fun JsonObject.n(k: String) = (this[k] as? JsonPrimitive)?.longOrNull ?: 0L

fun parseCardInfo(body: String): Map<String, CardInfo> = runCatching {
    Json.parseToJsonElement(body).jsonObject.mapValues { (_, v) ->
        val o = v.jsonObject
        val t = o["tokens"] as? JsonObject ?: JsonObject(emptyMap())
        val s = o["spec"] as? JsonObject
        CardInfo(
            t.n("input"),
            t.n("output"),
            t.n("cacheWrite"),
            t.n("cacheRead"),
            (s?.get("done") as? JsonPrimitive)?.intOrNull,
            (s?.get("total") as? JsonPrimitive)?.intOrNull,
            (s?.get("missing") as? JsonPrimitive)?.booleanOrNull == true,
        )
    }
}.getOrDefault(emptyMap())
