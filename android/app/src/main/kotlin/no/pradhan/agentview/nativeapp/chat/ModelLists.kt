package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.net.protocolJson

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
