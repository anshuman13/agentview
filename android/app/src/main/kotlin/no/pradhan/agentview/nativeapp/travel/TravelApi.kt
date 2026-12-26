package no.pradhan.agentview.nativeapp.travel

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.io.File

/** The /api/travel routes of the hub. Calls throw; travelWrite and the callers turn failures into notices. */
internal class TravelApi(private val api: Api) {
    suspend fun travel() = parseTravel(api.get("/api/travel"))
    suspend fun scan() = parseScan(api.post("/api/travel/scan", "{}"))
    suspend fun file(id: String) = api.bytes("/api/travel/file?id=${enc(id)}")
    fun fileLink(id: String) = api.link("/api/travel/file?id=${enc(id)}")
    fun exportLink(tripId: String) = api.link("/api/travel/export?trip=${enc(tripId)}")

    // Saves the fields sent and no others.
    private suspend fun save(body: String): Trip =
        protocolJson.decodeFromString(Trip.serializer(), api.post("/api/travel/trip", body))
    suspend fun saveTrip(old: Trip, new: Trip) = save(tripJson(old, new))

    // The note the trip has after it: another one when it changed since `was`.
    suspend fun saveNotes(id: String, notes: String, was: String) = save(notesJson(id, notes, was)).notes

    // False when the item was taken out meanwhile; `again` puts it back.
    suspend fun savePlanItem(trip: String, item: PlanItem, again: Boolean): Boolean {
        val saved = api.post("/api/travel/plan", planItemJson(trip, item, again))
        return !protocolJson.decodeFromString(ItemSaved.serializer(), saved).gone
    }

    suspend fun removePlanItem(trip: String, id: String) = api.post(
        "/api/travel/plan",
        buildJsonObject {
            put("trip", trip)
            put("remove", id)
        }.toString()
    )

    suspend fun deleteTrip(id: String) = api.post("/api/travel/trip/delete", idJson(id))
    suspend fun check(tripId: String, itemId: String, done: Boolean) =
        api.post("/api/travel/check", checkJson(tripId, itemId, done))
    suspend fun setHome(home: String) = api.post("/api/travel/home", buildJsonObject { put("home", home) }.toString())
    suspend fun updateReceipt(body: String) = api.post("/api/travel/receipt/update", body)
    suspend fun deleteReceipt(id: String) = api.post("/api/travel/receipt/delete", idJson(id))

    suspend fun addReceipt(tripId: String, name: String, mime: String, bytes: ByteArray, slow: Boolean = false) =
        attempt {
            val trip = if (tripId.isEmpty()) "" else "trip=${enc(tripId)}&"
            api.postBytes("/api/travel/receipt?${trip}name=${enc(name)}", mime, bytes, slow = slow)
        }

    // The hub picks the trip.
    suspend fun addReceipt(name: String, mime: String, file: File): Receipt = protocolJson.decodeFromString(
        Receipt.serializer(),
        api.postFile("/api/travel/receipt?name=${enc(name)}", mime, file)
    )
}

internal val Hub.travel get() = TravelApi(api)
