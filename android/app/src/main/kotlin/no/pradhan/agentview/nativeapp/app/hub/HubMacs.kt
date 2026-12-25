package no.pradhan.agentview.nativeapp.app.hub

import android.content.SharedPreferences
import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.app.KnownMac
import no.pradhan.agentview.nativeapp.app.MacOption
import no.pradhan.agentview.nativeapp.app.knownAfter
import no.pradhan.agentview.nativeapp.app.parseMacs
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson

private const val MACS_KEY = "macs"
private val knownList = ListSerializer(KnownMac.serializer())

// The Macs that answer now. They are kept on the phone, so one that is off later still has its row.
suspend fun Hub.macs(origin: String): List<MacOption> =
    parseMacs(api.get("/api/connect", slow = true), origin).also { keepMacs(knownAfter(knownMacs(), it)) }

// Asks for the name of the Mac in use once, so notifications can say it.
internal suspend fun Hub.learnMac() {
    val mac = origin.value
    if (!readOnly && knownMacs().none { it.url == mac }) attempt { macs(mac) }
}

fun Hub.knownMacs(): List<KnownMac> = knownMacs(prefs)

fun knownMacs(prefs: SharedPreferences): List<KnownMac> = prefs.getString(MACS_KEY, null)?.let {
    runCatching { protocolJson.decodeFromString(knownList, it) }.getOrNull()
}.orEmpty()

fun Hub.forgetMac(url: String) = keepMacs(knownMacs().filter { it.url != url })

internal fun Hub.keepMacs(macs: List<KnownMac>) =
    prefs.edit().putString(MACS_KEY, protocolJson.encodeToString(knownList, macs)).apply()
