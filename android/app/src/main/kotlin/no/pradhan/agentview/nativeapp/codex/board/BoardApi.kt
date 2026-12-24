package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.putNotes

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
    // The session that drew it.
    val chat: String? = null,
    val drawing: SketchDrawing? = null,
)

// shared/board/sketch.ts SketchDrawing: the next version while a chat draws it, or after that failed. text and notes
// are what was asked, and waiting what was asked since, for the version after it.
@Immutable
@Serializable
data class SketchDrawing(
    // "drawing" or "failed".
    val state: String,
    val version: Int,
    val text: String = "",
    val notes: List<DesignNote> = emptyList(),
    val waiting: String? = null,
    val why: String? = null,
) {
    val failed get() = state == "failed"
}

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

// The bodies of POST /api/board/sketch without the card (shared/board/sketch.ts SketchAct). A change without text and
// notes tries again what failed. version is the one on show, which the notes are pinned on.
fun changeAct(key: SketchKey, version: Int?, text: String, notes: List<DesignNote>) = sketchAct("change", key) {
    put("text", text)
    if (version != null) put("version", version)
    putNotes(notes)
}

fun newestAct(key: SketchKey, version: Int) = sketchAct("newest", key) { put("version", version) }

fun drawAct(text: String) = buildJsonObject {
    put("op", "draw")
    put("text", text)
}

private fun sketchAct(op: String, key: SketchKey, build: JsonObjectBuilder.() -> Unit) = buildJsonObject {
    put("op", op)
    put("slug", key.slug)
    put("screen", key.screen)
    build()
}

private const val NOT_FOUND = 404

private fun sketchQuery(card: String, slug: String, screen: String) =
    "card=${enc(card)}&slug=${enc(slug)}&screen=${enc(screen)}"

// The task whose text links a sketch. A new one has no id yet, so the server finds the designs by its project.
@Immutable
data class SketchOwner(val card: String, val project: String?) {
    val query get() = "card=${enc(card)}&project=${enc(project.orEmpty())}"
}

/** The board routes of the server: the sketches and images in a card's text, and the designs it can link. */
internal class BoardApi(private val api: Api) {
    // Null when the card has no such link or the design is gone. The server reads the link itself, so a new one must
    // have reached Mordin first.
    suspend fun sketch(card: String, slug: String, screen: String): Result<CardSketch?> = attempt {
        try {
            protocolJson.decodeFromString<CardSketch>(api.get("/api/board/sketch?${sketchQuery(card, slug, screen)}"))
        } catch (e: ApiError) {
            if (e.code == NOT_FOUND) null else throw e
        }
    }

    // Has a sketch of the card drawn, or an older version made the newest. A chat may have to open first.
    suspend fun act(card: String, act: JsonObject): Result<CardSketch> = attempt {
        val body = JsonObject(act + ("card" to JsonPrimitive(card)))
        protocolJson.decodeFromString(api.post("/api/board/sketch", body.toString(), slow = true))
    }

    // The page of one version of a linked sketch.
    suspend fun sketchFile(card: String, slug: String, screen: String, version: Int): Result<ByteArray> =
        attempt { api.bytes("/api/board/sketch/file?${sketchQuery(card, slug, screen)}&version=$version") }

    // The screens the card can link, newest first.
    suspend fun designs(owner: SketchOwner): Result<List<LinkableSketch>> =
        attempt { protocolJson.decodeFromString(api.get("/api/board/designs?${owner.query}")) }

    // The newest version of a screen the card can link.
    suspend fun designFile(owner: SketchOwner, slug: String, screen: String): Result<ByteArray> = attempt {
        api.bytes("/api/board/designs/file?${owner.query}&slug=${enc(slug)}&screen=${enc(screen)}")
    }

    suspend fun image(card: String, path: String): Result<ByteArray> =
        attempt { api.bytes("/api/board/image?card=${enc(card)}&path=${enc(path)}") }

    // Keeps an image for a task and gives its path.
    suspend fun addImage(name: String, mime: String, bytes: ByteArray): Result<String> = attempt {
        val said = api.postBytes("/api/board/image?name=${enc(name)}", mime, bytes)
        protocolJson.parseToJsonElement(said).jsonObject.getValue("path").jsonPrimitive.content
    }
}
