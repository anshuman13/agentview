package no.pradhan.agentview.nativeapp.app.push

import kotlinx.serialization.Serializable

// Mordin's place in PushState.places; a Mac's is its address.
const val MORDIN = "mordin"

const val OTHER_SERVER = "other_server"
const val NO_SERVER = "no_server"
const val BAD_ADDRESS = "bad_address"

// Where a push goes and the public keys it is encrypted with. All of it is secret, so it never prints itself.
@Serializable
data class PushKeys(val endpoint: String, val p256dh: String, val auth: String) {
    override fun toString() = "PushKeys"
}

// What a Mac or Mordin has: the registration it stored, why it refused the last one, and if it reaches the ntfy server.
@Serializable
data class PushPlace(
    val url: String,
    val sent: PushKeys? = null,
    val refused: String = "",
    val reachable: Boolean = true
)

// `on` is your choice. `keys` is there once the distributor gave an endpoint, `failure` when it would not or took it
// back.
@Serializable
data class PushState(
    val on: Boolean = false,
    val keys: PushKeys? = null,
    val failure: String = "",
    val hub: String = "",
    val places: List<PushPlace> = emptyList()
) {
    fun place(url: String) = places.firstOrNull { it.url == url } ?: PushPlace(url)

    fun with(place: PushPlace) = copy(places = places.filter { it.url != place.url } + place)

    fun registeredAt(url: String) = place(url).let { on && keys != null && it.sent == keys && it.refused.isEmpty() }
}

enum class PushTap { Install, TurnOn, Nothing, Renew, Send, Menu }

data class PushRow(val value: String, val line: String?, val tap: PushTap)

private fun notSetUp(line: String, tap: PushTap) = PushRow("Not set up", line, tap)

// The row "When Mekk is closed". When several lines apply, the first one here shows.
fun pushRow(state: PushState, installed: Boolean, mac: String, macName: String, phoneReaches: Boolean): PushRow = when {
    !installed -> notSetUp("Install ntfy from F-Droid and set your server in it", PushTap.Install)
    state.failure.isNotEmpty() -> notSetUp(state.failure, PushTap.TurnOn)
    !state.on -> PushRow("Off", "Set your own server as default in ntfy, then tap here", PushTap.TurnOn)
    state.keys == null -> PushRow("Setting up", null, PushTap.Nothing)
    else -> {
        val places = listOf(macName to state.place(mac), "Mordin" to state.place(MORDIN))
        refusedRow(places) ?: PushRow("On", onLine(places, state.keys, phoneReaches), PushTap.Menu)
    }
}

private fun refusedRow(places: List<Pair<String, PushPlace>>): PushRow? {
    val refused = places.filter { it.second.refused.isNotEmpty() }
    val noServer = refused.firstOrNull { it.second.refused == NO_SERVER }?.second
    return when {
        refused.isEmpty() -> null
        refused.any { it.second.refused == OTHER_SERVER } ->
            notSetUp("Set ntfy to your own server first", PushTap.Renew)
        noServer != null -> {
            val where = if (noServer.url == MORDIN) "Mordin's Mac" else "this Mac"
            notSetUp("No ntfy server is set on $where", PushTap.Send)
        }
        else -> notSetUp("${refused.first().first} did not accept the address from ntfy", PushTap.Renew)
    }
}

private fun onLine(places: List<Pair<String, PushPlace>>, keys: PushKeys, phoneReaches: Boolean): String? {
    if (!phoneReaches) return "Can't reach your ntfy server. Is NetBird connected?"
    return places.firstOrNull { !it.second.reachable }?.let { "${it.first} can't reach your ntfy server" }
        ?: places.firstOrNull { it.second.sent != keys }?.let { "Not sent to ${it.first} yet" }
}
