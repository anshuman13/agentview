package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.app.shouldTrack
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.chat.transcript.chatTranscriptView
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.personalRoot
import no.pradhan.agentview.nativeapp.ui.TextSize
import no.pradhan.agentview.nativeapp.ui.codeFontSize
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.transcriptText

suspend fun Hub.refreshSettings() {
    val s = attempt { api.settings() }.getOrNull() ?: return
    ACCOUNT_LABEL.putAll(s.accountLabels)
    personalRoot = s.personalRoot
    deploy.value = s.deploy
    providers.value = s.providers
    defaultProvider.value = s.defaultProvider
    featureUse.value = s.featureUse
    hiddenFeatures.value = s.hiddenFeatures
}

fun Hub.setFeatureUse(on: Boolean) {
    if (readOnly) return
    viewModelScope.launch {
        attempt { api.setFeatureUse(on) }
            .onSuccess { featureUse.value = it }
            .onFailure { notify("Could not save feature analytics. Try again.") }
    }
}

fun Hub.setHiddenFeatures(
    next: List<String>,
    text: String,
    back: List<String>,
    snack: (String, (() -> Unit)?) -> Unit
) {
    if (readOnly) return
    viewModelScope.launch {
        attempt { api.setHiddenFeatures(next) }
            .onSuccess {
                hiddenFeatures.value = it
                snack(text) { setHiddenFeatures(back, "Undone", next, snack) }
            }
            .onFailure { snack("Could not save. Nothing changed, try again.", null) }
    }
}

fun Hub.track(id: String) {
    if (!shouldTrack(featureUse.value, readOnly, id)) return
    viewModelScope.launch { attempt { api.trackFeature(id) }.onSuccess { if (!it) featureUse.value = false } }
}

fun Hub.setDefaultProvider(id: String) {
    defaultProvider.value = id
    viewModelScope.launch { attempt { api.setDefaultProvider(id) } }
}

fun Hub.setMuted(sessionId: String, on: Boolean) {
    muted.value = if (on) muted.value + sessionId else muted.value - sessionId
    prefs.edit().putStringSet("muted", muted.value).apply()
}

fun Hub.setQuietHours(value: String) {
    quietHours.value = value
    prefs.edit().putString("quietHours", value).apply()
}

fun Hub.saveOrigin(value: String) {
    val v = value.trim().trimEnd('/').let { if (it.isEmpty() || "://" in it) it else "http://$it" }
    if (v.isEmpty()) return
    prefs.edit().putString("origin", v).apply()
    origin.value = v
    liveLoaded.value = false
    store.reset()
    codex.reset()
    setup.reset()
    workspace.value = Workspace()
    workspaceAt = 0
    mcpGroups.value = emptyMap()
    bin.value = emptyList()
    stream.resetResume()
    stream.start()
    checkUpdate(force = true)
}

fun Hub.setChatSegment(value: String) {
    chatSegment.value = value
    prefs.edit().putString("chatSegment", value).apply()
}

fun Hub.setCodexFilter(value: String) {
    codexFilter.value = value
    prefs.edit().putString("codexFilter", value).apply()
}

fun Hub.setTranscriptView(value: String) {
    transcriptView.value = value
    prefs.edit().putString("transcriptView", value).apply()
}

fun Hub.setChatTranscriptView(chat: String, value: String) {
    chatViews.value = chatViews.value + (chat to value)
    prefs.edit().putString("chatTranscriptViews", protocolJson.encodeToString(chatViewsSer, chatViews.value)).apply()
}

fun Hub.chatView(chat: String = store.wanted) = chatTranscriptView(chatViews.value, chat, transcriptView.value)

internal val chatViewsSer = MapSerializer(String.serializer(), String.serializer())

fun Hub.setTranscriptWidth(value: String) {
    transcriptWidth.value = value
    prefs.edit().putString("transcriptWidth", value).apply()
}

fun Hub.setCodeFont(value: Int) {
    codeFont.value = value
    codeFontSize = value
    prefs.edit().putInt("codeFont", value).apply()
}

fun Hub.setCodeWrap(on: Boolean) {
    codeWrap = on
    prefs.edit().putBoolean("codeWrap", on).apply()
}

fun Hub.setTranscriptText(size: TextSize) {
    transcriptText = size
    prefs.edit().putString("transcriptText", size.key).apply()
}

fun Hub.setTheme(value: String) {
    theme.value = value
    prefs.edit().putString("theme", value).apply()
}
