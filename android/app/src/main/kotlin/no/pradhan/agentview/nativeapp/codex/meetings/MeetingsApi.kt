package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.overview.Spot
import no.pradhan.agentview.nativeapp.codex.overview.SpotLine
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

private const val NOT_FOUND = 404

/** The meeting transcript routes of the hub; the text stays there and is read on demand. */
internal class MeetingsApi(private val api: Api) {
    suspend fun transcript(profile: String, id: String): Result<String?> = attempt {
        try {
            val body = api.get("/api/assistant/transcript?profile=${enc(profile)}&id=${enc(id)}")
            protocolJson.parseToJsonElement(body).jsonObject["text"]?.jsonPrimitive?.contentOrNull
        } catch (e: ApiError) {
            if (e.code == NOT_FOUND) null else throw e
        }
    }

    // span is when the meetings start.
    suspend fun searchTranscripts(query: String, profile: String?, span: LongRange? = null): List<TranscriptHit> {
        val scope = profile?.let { "&profile=${enc(it)}" }.orEmpty() +
            span?.let { "&from=${it.first}&to=${it.last + 1}" }.orEmpty()
        val body = api.get("/api/assistant/transcripts/search?q=${enc(query)}$scope")
        val hits = protocolJson.parseToJsonElement(body).jsonObject["hits"] as? JsonArray ?: return emptyList()
        return hits.mapNotNull { h ->
            val o = h as? JsonObject ?: return@mapNotNull null
            fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
            TranscriptHit(
                s("profile") ?: return@mapNotNull null,
                s("id") ?: return@mapNotNull null,
                s("snippet").orEmpty(),
                spotOf(o["spot"])
            )
        }
    }
}

// null when the hub does not know the line.
internal fun spotOf(v: JsonElement?): Spot? {
    val o = v as? JsonObject ?: return null
    fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull.orEmpty()
    val lines = (o["lines"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
    return Spot(o.s("who"), o.s("sentence"), lines.map { SpotLine(it.s("who"), it.s("text")) }, o.s("at").toInt())
}

internal val Hub.meetings get() = MeetingsApi(api)
