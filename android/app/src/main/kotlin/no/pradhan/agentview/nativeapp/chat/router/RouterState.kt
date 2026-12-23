package no.pradhan.agentview.nativeapp.chat.router

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.refreshSettings
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson

private const val NOT_READ = "Could not read OpenRouter's models"

// OpenRouter's settings as the server has them. A failure is said in the app's own words only, because what the server
// or the network answers could hold the key.
class RouterState(
    private val scope: CoroutineScope,
    private val call: suspend (patch: JsonObject?, refresh: Boolean) -> RouterView
) {
    var view by mutableStateOf<RouterView?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var failed by mutableStateOf<String?>(null)
        private set

    // Counts the requests: the answer to an earlier one is dropped. A change reads the settings again itself, so
    // nothing else reads them while one is on its way.
    private var asks = 0
    private var changes = 0

    fun read(refresh: Boolean) {
        if (changes == 0) ask(null, refresh, NOT_READ) {}
    }

    fun use(model: RouterModel) = ask(selection(model), false, "Could not use ${modelName(model.id)}") {}

    // Shows at once, so a second star made meanwhile builds on it.
    fun star(id: String, on: Boolean) {
        val before = view ?: return
        val next = if (on) before.favorites + id else before.favorites - id
        view = before.copy(favorites = next)
        ask(favorites(next), false, "Could not save the star", { view = before }) {}
    }

    fun saveKey(key: String, onSaved: () -> Unit) =
        ask(keyPatch(key), false, "Could not save the key. Check that it is whole.", onDone = onSaved)

    fun removeKey() = ask(keyPatch(null), false, "Could not remove the key") {}

    private fun ask(
        patch: JsonObject?,
        refresh: Boolean,
        why: String,
        undo: () -> Unit = {},
        onDone: () -> Unit
    ) {
        val n = ++asks
        if (patch != null) changes++
        busy = true
        failed = null
        scope.launch {
            val got = attempt { call(patch, refresh) }
            if (patch != null) changes--
            // A saved change counts even when a later request has the newer view.
            if (got.isSuccess) onDone()
            if (n != asks) return@launch
            got.onSuccess { view = it }.onFailure { undo() }
            failed = if (got.isFailure) why else null
            busy = false
        }
    }
}

private fun selection(model: RouterModel) = buildJsonObject {
    putJsonObject("selection") {
        put("id", model.id)
        put("billing", consentOf(model))
    }
}

private fun favorites(ids: List<String>) = buildJsonObject {
    putJsonArray("favorites") { ids.forEach { add(JsonPrimitive(it)) } }
}

private fun keyPatch(key: String?) = buildJsonObject {
    if (key == null) put("key", JsonNull) else put("key", key.trim())
}

private suspend fun Hub.routerSettings(patch: JsonObject?, refresh: Boolean): RouterView {
    if (patch != null) {
        api.saveRouterSettings(patch.toString())
        refreshSettings()
    }
    return protocolJson.decodeFromString(RouterView.serializer(), api.routerSettings(refresh))
}

// Read when it opens; fresh asks OpenRouter for its models again instead of what the Mac has.
@Composable
internal fun rememberRouter(hub: Hub, fresh: Boolean): RouterState {
    val scope = rememberCoroutineScope()
    val router = remember(hub, scope) { RouterState(scope) { patch, refresh -> hub.routerSettings(patch, refresh) } }
    LaunchedEffect(router) { router.read(fresh) }
    return router
}
