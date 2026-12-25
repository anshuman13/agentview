package no.pradhan.agentview.nativeapp.app.address

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

// The reply of GET /api/connect/who (shared/protocol.ts AddressOwner).
@Serializable
private data class Owner(val who: String = "", val name: String = "", val url: String = "")

fun ownerStep(body: String): AddressStep {
    val o = protocolJson.decodeFromString(Owner.serializer(), body)
    return when {
        o.who == "mac" && o.name.isNotEmpty() && o.url.isNotEmpty() -> AddressStep.Found(o.name, o.url)
        o.who == "stranger" -> AddressStep.Stranger
        o.who == "nobody" -> AddressStep.Nobody
        else -> AddressStep.Unknown
    }
}

suspend fun Hub.whoIsAt(address: String) = ownerStep(api.get("/api/connect/who?address=${enc(address)}"))
