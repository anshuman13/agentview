package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// What POST /api/board is asked for each card: its linked chats, repo and spec.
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
