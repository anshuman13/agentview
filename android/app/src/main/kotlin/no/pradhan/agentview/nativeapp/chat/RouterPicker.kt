package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.refreshSettings
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.TextField

private val MODEL_ID = Regex("""[\w~.-]+/[\w.-]+(?::[\w.-]+)*""")
private const val MATCHES = 6
private const val ID_LIMIT = 200

@Serializable
private class Model(val id: String, val billing: String, val tools: Boolean = false, val context: Int? = null)

@Serializable
private class Catalog(val stale: Boolean, val models: List<Model>)

@Serializable
private class View(val hasKey: Boolean, val favorites: List<String>, val selection: Model?, val catalog: Catalog)

fun routerDetail(billing: String, tools: Boolean, context: Int?): String {
    val price = when (billing) {
        "paid" -> "Paid"
        "free" -> "Free"
        else -> "Unverified, charges possible"
    }
    val support = if (billing != "unknown" && tools) "Tools" else "Chat only"
    return "$price · $support · Context ${context ?: "unknown"}"
}

@Composable
fun RouterPicker(hub: Hub, modifier: Modifier = Modifier, pick: ((String?) -> Unit)? = null) {
    var view by remember { mutableStateOf<View?>(null) }
    var query by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun load(patch: JsonObject? = null, refresh: Boolean = false) {
        busy = true
        pick?.invoke(null)
        scope.launch {
            failed = attempt {
                val initial = view == null
                view = hub.routerSettings(patch, refresh)
                if (initial) query = view?.selection?.id.orEmpty()
            }.isFailure
            busy = false
        }
    }
    LaunchedEffect(Unit) { load() }
    val current = view
    Column(modifier) {
        if (pick == null) KeyEditor(current?.hasKey == true, busy || hub.readOnly) { load(it) }
        fun change(value: String) {
            query = value
            pick?.invoke(null)
        }
        TextField(query, ::change, placeholder = "Search or enter a model ID", singleLine = true)
        Button("Refresh catalog", { load(refresh = true) }, enabled = !busy)
        if (failed) ListRow("Could not update OpenRouter. Check the ID and refresh.")
        if (current != null) {
            Options(current, query.trim(), !busy && !hub.readOnly, pick, ::change) { load(it) }
        }
    }
}

@Composable
private fun Options(
    current: View,
    id: String,
    enabled: Boolean,
    pick: ((String?) -> Unit)?,
    change: (String) -> Unit,
    save: (JsonObject) -> Unit
) {
    Column {
        if (current.catalog.stale) ListRow("Catalog unavailable. Refresh to select.")
        if (pick == null) current.selection?.let { ListRow("Default · ${it.billing}", it.id) }

        val ids = current.favorites + current.catalog.models.map { it.id }
        ids.distinct().filter { it != id && it.contains(id, true) }.take(MATCHES).forEach {
            ListRow(it, if (it in current.favorites) "Favorite" else null, onClick = { change(it) })
        }
        if (!MODEL_ID.matches(id) || id.length > ID_LIMIT) return@Column
        Favorite(current.favorites, id, enabled, save)
        val model = current.catalog.models.find { it.id == id } ?: Model(id, "unknown")
        ConfirmModel(model, enabled && !current.catalog.stale, pick, save)
    }
}

@Composable
private fun KeyEditor(saved: Boolean, disabled: Boolean, save: (JsonObject) -> Unit) {
    Column {
        var key by remember { mutableStateOf("") }
        TextField(
            key,
            { key = it },
            placeholder = if (saved) "Replace saved key" else "OpenRouter key",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            singleLine = true
        )
        Button("Save key", {
            save(buildJsonObject { put("key", key.trim()) })
            key = ""
        }, enabled = !disabled && key.isNotBlank())
        if (saved) Button("Remove key", { save(buildJsonObject { put("key", JsonNull) }) }, enabled = !disabled)
    }
}

@Composable
private fun ConfirmModel(model: Model, enabled: Boolean, pick: ((String?) -> Unit)?, save: (JsonObject) -> Unit) {
    val id = model.id
    val billing = if (model.billing == "unknown") "manual" else model.billing
    val prefix = when (billing) {
        "manual" -> "Accept possible charges and "
        "paid" -> "Accept charges and "
        else -> ""
    }
    Column {
        ListRow(id)
        ListRow(routerDetail(model.billing, model.tools, model.context))
        val blocked = billing == "manual" && (id.endsWith(":free") || id == "openrouter/free")
        Button(prefix + if (pick == null) "set default" else "use for this chat", {
            if (pick != null) {
                pick("$billing:$id")
            } else {
                save(
                    buildJsonObject {
                        putJsonObject("selection") {
                            put("id", id)
                            put("billing", billing)
                        }
                    }
                )
            }
        }, enabled = enabled && !blocked)
    }
}

private suspend fun Hub.routerSettings(patch: JsonObject?, refresh: Boolean): View {
    if (patch != null) {
        api.saveRouterSettings(patch.toString())
        refreshSettings()
    }
    return protocolJson.decodeFromString(View.serializer(), api.routerSettings(refresh))
}

@Composable
private fun Favorite(fav: List<String>, id: String, enabled: Boolean, save: (JsonObject) -> Unit) {
    Button(if (id in fav) "Remove favorite" else "Add favorite", {
        val next = if (id in fav) fav - id else fav + id
        save(
            buildJsonObject {
                putJsonArray("favorites") {
                    next.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) }
                }
            }
        )
    }, enabled = enabled)
}
