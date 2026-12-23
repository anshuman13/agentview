package no.pradhan.agentview.nativeapp.app.push

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.HUB_PUSH_PATH
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.MORDIN_PUSH_PATH
import no.pradhan.agentview.nativeapp.net.PUSH_PATH
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.util.concurrent.ConcurrentHashMap

private const val STATE_KEY = "state"
private const val REFUSED_CODE = 400

@Serializable
data class PushReply(val ok: Boolean = false, val reachable: Boolean = true, val hub: String = "")

// The app that receives pushes for others, ntfy.
interface Distributor {
    fun installed(): Boolean

    // Null when none was picked or the picked one is gone.
    fun chosen(): String?
    fun register()
    fun unregister()

    // Gives up the endpoint and asks for another at the same distributor.
    fun renew()
}

interface PushNet {
    suspend fun register(base: String, path: String, keys: PushKeys): PushReply
    suspend fun remove(base: String, path: String, endpoint: String)
    suspend fun healthy(endpoint: String): Boolean
}

// This phone's push registration: turned on and off here, kept on the phone, and sent to the Mac in use and to Mordin.
// One per process, since a new endpoint can also arrive with the app closed.
class Registration(
    private val store: KeyValue,
    private val distributor: Distributor,
    private val net: PushNet,
    private val scope: CoroutineScope,
    private val origin: () -> String,
    private val readOnly: () -> Boolean
) {
    private val _state = MutableStateFlow(
        store.get(STATE_KEY)?.let {
            runCatching { protocolJson.decodeFromString(PushState.serializer(), it) }.getOrNull()
        } ?: PushState()
    )
    val state: StateFlow<PushState> = _state

    // Only what the last check with Settings open found.
    private val _phoneReaches = MutableStateFlow(true)
    val phoneReaches: StateFlow<Boolean> = _phoneReaches

    // Who took the registration since the app was last opened. A Mac can lose it without the phone knowing: it drops an
    // address ntfy says is gone, and a moved or restored one starts without.
    private val confirmed = ConcurrentHashMap.newKeySet<String>()

    private val sending = Mutex()
    private var started = false

    @Synchronized private fun change(f: (PushState) -> PushState) {
        val next = f(_state.value)
        if (next == _state.value) return
        store.put(STATE_KEY, protocolJson.encodeToString(PushState.serializer(), next))
        _state.value = next
    }

    fun installed() = distributor.installed()

    // The app came to the front: once per process the distributor is asked again, and everyone gets what it gave again.
    fun start() {
        if (readOnly()) return
        if (state.value.on) {
            if (distributor.chosen() == null) {
                lost("")
            } else if (!started) {
                distributor.register()
            }
            started = true
        }
        confirmed.clear()
        sendSoon()
    }

    fun turnOn() {
        if (readOnly()) return
        started = true
        change { it.copy(on = true, keys = null, failure = "") }
        distributor.register()
    }

    fun renew() {
        if (readOnly()) return
        change { s -> s.copy(on = true, keys = null, failure = "") }
        distributor.renew()
    }

    fun turnOff() {
        if (readOnly()) return
        change { it.copy(on = false, keys = null, failure = "") }
        distributor.unregister()
        sendSoon()
    }

    fun newEndpoint(keys: PushKeys) {
        change { s ->
            when {
                !s.on || s.keys == keys -> s
                else -> s.copy(keys = keys, failure = "", places = s.places.map { it.copy(refused = "") })
            }
        }
        sendSoon()
    }

    // The distributor has no registration for Mekk any more, or would not give one.
    fun lost(why: String) {
        if (!state.value.on) return
        change { it.copy(on = false, keys = null, failure = why) }
        sendSoon()
    }

    // A passing failure to register again leaves the endpoint that still works.
    fun failed(why: String, passing: Boolean) {
        if (!passing || state.value.keys == null) lost(why)
    }

    fun sendSoon() {
        scope.launch { send() }
    }

    // Gives the registration to who has not confirmed it. When it is off, takes it from who still has it. What fails
    // stays as it was, for the next start or connect.
    suspend fun send() = sending.withLock {
        if (readOnly()) return@withLock
        val now = state.value
        val keys = now.keys
        val here = origin()
        coroutineScope {
            if (keys != null) {
                val urls = (listOf(here, MORDIN) + now.places.filter { it.sent != null }.map { it.url }).distinct()
                urls.filter { !now.registeredAt(it) || it !in confirmed }
                    .map { async { give(it, here, keys) } }.awaitAll()
            } else if (!now.on) {
                now.places.map { async { take(it, here) } }.awaitAll()
            }
        }
    }

    // While Settings is open: does the phone reach the ntfy server, and do the Mac in use and Mordin?
    suspend fun check() {
        val keys = state.value.keys ?: return
        coroutineScope {
            launch { _phoneReaches.value = net.healthy(keys.endpoint) }
            confirmed.clear()
            // In the process's scope: cut off halfway, a Mac could keep an endpoint the phone does not know it has.
            scope.launch { send() }.join()
        }
    }

    // Mordin is reached through the Mac in use, and at its own address when that Mac does not answer.
    private suspend fun <T> reach(url: String, here: String, call: suspend (String, String) -> T): Result<T> {
        if (url != MORDIN) return attempt { call(url, PUSH_PATH) }
        val first = attempt { call(here, MORDIN_PUSH_PATH) }
        val hub = state.value.hub
        val answered = first.isSuccess || (first.exceptionOrNull() as? ApiError)?.code == REFUSED_CODE
        return if (answered || hub.isEmpty()) first else attempt { call(hub, HUB_PUSH_PATH) }
    }

    private suspend fun give(url: String, here: String, keys: PushKeys) {
        reach(url, here) { base, path -> net.register(base, path, keys) }.onSuccess { r ->
            if (!r.ok) return
            confirmed += url
            change { s ->
                s.with(PushPlace(url, sent = keys, reachable = r.reachable))
                    .copy(hub = r.hub.trimEnd('/').ifEmpty { s.hub })
            }
        }.onFailure { e ->
            if (e is ApiError && e.code == REFUSED_CODE) {
                val why = e.reason ?: BAD_ADDRESS
                change { s -> if (s.keys == keys) s.with(s.place(url).copy(refused = why)) else s }
            }
        }
    }

    private suspend fun take(place: PushPlace, here: String) {
        val had = place.sent?.endpoint
        val done = had == null ||
            reach(place.url, here) { base, path -> net.remove(base, "$path/remove", had) }.isSuccess
        if (done) change { s -> s.copy(places = s.places - place) }
    }
}
