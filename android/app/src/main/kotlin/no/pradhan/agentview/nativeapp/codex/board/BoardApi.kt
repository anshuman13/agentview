package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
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
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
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

// shared/board/sketch.ts CardSketch: a sketch that a card links, with its versions, oldest first.
@Immutable
@Serializable
data class CardSketch(
    val slug: String,
    val screen: String,
    val name: String = "",
    // "desktop" or "phone".
    val app: String = "",
    val versions: List<DesignVersion> = emptyList(),
)

// shared/board/sketch.ts LinkableSketch: a screen that a card can link. title is its design's, version and at are its
// newest version's.
@Immutable
@Serializable
data class LinkableSketch(
    val slug: String,
    val screen: String,
    val name: String = "",
    val title: String = "",
    val app: String = "",
    val version: Int = 0,
    val at: Double = 0.0,
)

private const val NOT_FOUND = 404

private fun sketchQuery(card: String, slug: String, screen: String) =
    "card=${enc(card)}&slug=${enc(slug)}&screen=${enc(screen)}"

/** The board routes of the server: each card's tokens and its spec's task boxes, and the sketches in its text. */
internal class BoardApi(private val api: Api) {
    suspend fun info(ask: String): Result<Map<String, CardInfo>> =
        attempt { parseCardInfo(api.post("/api/board", ask)) }

    // Null when the card has no such link or the design is gone. The server reads the link itself, so a new one must
    // have reached Mordin first.
    suspend fun sketch(card: String, slug: String, screen: String): Result<CardSketch?> = attempt {
        try {
            protocolJson.decodeFromString<CardSketch>(api.get("/api/board/sketch?${sketchQuery(card, slug, screen)}"))
        } catch (e: ApiError) {
            if (e.code == NOT_FOUND) null else throw e
        }
    }

    // The page of one version of a linked sketch.
    suspend fun sketchFile(card: String, slug: String, screen: String, version: Int): Result<ByteArray> =
        attempt { api.bytes("/api/board/sketch/file?${sketchQuery(card, slug, screen)}&version=$version") }

    // The screens the card can link, newest first.
    suspend fun designs(card: String): Result<List<LinkableSketch>> =
        attempt { protocolJson.decodeFromString(api.get("/api/board/designs?card=${enc(card)}")) }

    // The newest version of a screen the card can link, for its small picture.
    suspend fun designFile(card: String, slug: String, screen: String): Result<ByteArray> =
        attempt { api.bytes("/api/board/designs/file?${sketchQuery(card, slug, screen)}") }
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
