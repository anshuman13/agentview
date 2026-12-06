package no.pradhan.agentview.nativeapp.travel

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

/** The /api/travel routes of the hub. Calls throw; travelWrite and the callers turn failures into notices. */
internal class TravelApi(private val api: Api) {
    suspend fun travel() = parseTravel(api.get("/api/travel"))
    suspend fun scan() = parseScan(api.post("/api/travel/scan", "{}"))
    suspend fun file(id: String) = api.bytes("/api/travel/file?id=${enc(id)}")
    fun fileLink(id: String) = api.link("/api/travel/file?id=${enc(id)}")
    fun exportLink(tripId: String) = api.link("/api/travel/export?trip=${enc(tripId)}")

    /** Saves [trip] (a new one when its id is empty) with the given notes or plan, and returns it as stored. */
    suspend fun saveTrip(trip: Trip, notes: String? = null, plan: List<PlanItem>? = null): Trip =
        protocolJson.decodeFromString(Trip.serializer(), api.post("/api/travel/trip", tripJson(trip, notes, plan)))

    suspend fun deleteTrip(id: String) = api.post("/api/travel/trip/delete", idJson(id))
    suspend fun check(tripId: String, itemId: String, done: Boolean) =
        api.post("/api/travel/check", checkJson(tripId, itemId, done))
    suspend fun setHome(home: String) = api.post("/api/travel/home", buildJsonObject { put("home", home) }.toString())
    suspend fun updateReceipt(body: String) = api.post("/api/travel/receipt/update", body)
    suspend fun deleteReceipt(id: String) = api.post("/api/travel/receipt/delete", idJson(id))

    /** Uploads a receipt file, to [tripId] or (when empty) the trip its date falls in; the reply is the receipt. */
    suspend fun addReceipt(tripId: String, name: String, mime: String, bytes: ByteArray, slow: Boolean = false) =
        attempt {
            val trip = if (tripId.isEmpty()) "" else "trip=${enc(tripId)}&"
            api.postBytes("/api/travel/receipt?${trip}name=${enc(name)}", mime, bytes, slow = slow)
        }
}

internal val Hub.travel get() = TravelApi(api)
