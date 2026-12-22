package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.providerModes

private val modelList = ListSerializer(ModelInfo.serializer())

fun parseModels(s: String?): List<ModelInfo> = s?.let {
    runCatching { protocolJson.decodeFromString(modelList, it) }.getOrNull()
} ?: emptyList()

fun encodeModels(models: List<ModelInfo>): String = protocolJson.encodeToString(modelList, models)

// The server's model set of a provider (Claude and OpenRouter share one), so each set keeps its own models and last
// model.
fun modelGroup(
    provider: String?,
    options: List<ProviderOption>
) = options.firstOrNull { it.id == provider }?.modelSet ?: provider ?: "claude"

fun modelsKey(group: String) = if (group == "claude") "models" else "models:$group"

fun lastModelKey(group: String) = if (group == "claude") "lastModel" else "lastModel:$group"

fun startModel(models: List<ModelInfo>, last: String?): String? =
    models.firstOrNull { it.value == last }?.value

// The model row the sheet checks: the picked or last model when
// shown, else the first shown, which the chat gets when none is sent.
fun checkedModel(shown: List<ModelInfo>, model: String?): String? =
    if (shown.any { it.value == model }) model else shown.firstOrNull()?.value

// The "Start as" choices of the new chat sheet: no
// mode keeps the chat's default; the others are set once the chat opens, and Build puts /build and the request in the
// composer.
class StartMode(val label: String, val mode: String?, val draft: ((String) -> String)? = null)

val START_MODES = listOf(
    StartMode("Auto", null),
    StartMode("Plan first", "plan"),
    StartMode("Build", null) { "/build $it" }
)

// helpers: how many a build may use, null for its default.
fun startTexts(m: StartMode, text: String?, helpers: Int? = null): Pair<String?, String?> {
    val draft = m.draft ?: return null to text
    return draft(listOfNotNull(helpers?.let { "helpers $it" }, text.orEmpty()).joinToString(" ")) to null
}

// The saved chats of a repo that are not open, newest first, for the Continue section of the new chat sheet.
fun recentInRepo(saved: List<SavedSession>, openIds: Collection<String?>, cwd: String?, n: Int = 3) =
    saved.filter { it.cwd == cwd && it.sessionId !in openIds }.sortedByDescending { it.lastModified }.take(n)

fun startModeFor(mode: String?, provider: String?): String? {
    val offered = providerModes(provider).map { it.value }
    if (mode == null || mode in offered) return mode
    return if (mode == "plan" && "readOnly" in offered) "readOnly" else "default"
}
