package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.NEW_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.start.RepoChoice
import no.pradhan.agentview.nativeapp.net.NewChatInfo
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.newSessionCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices

// The project of the open chat, and all of them.
internal fun Hub.projects(from: String?): Pair<String?, List<RepoChoice>> {
    val ws = workspace.value
    return newChatChoices(groupByRepo(store.state.value.live, ws), ws, from)
}

// Opens the page of a new chat, in `project` when one is given. No chat is made before its Start.
fun Hub.openNew(
    project: String? = null,
    from: String? = store.state.value.session?.cwd,
    text: ((String?) -> String)? = null
) {
    val (here, all) = projects(from)
    fresh.open(project, here ?: all.firstOrNull()?.key, text)
    go(Place(NEW_ROUTE))
}

internal suspend fun Hub.readNewInfo(cwd: String) {
    val got = attempt {
        protocolJson.decodeFromString(NewChatInfo.serializer(), api.get("/api/new-chat?cwd=${enc(cwd)}"))
    }.getOrNull() ?: return
    if (fresh.state.value.cwd == cwd) fresh.info.value = got
}

// The model you picked last, in a project whose last chat had none.
private fun Hub.usualModel(): String? {
    val info = fresh.info.value?.takeIf { it.how.model == null } ?: return null
    val group = modelGroup(info.provider ?: defaultProvider.value, providers.value)
    return lastModel(group)?.takeIf { m -> group != "openrouter" && modelsOf(group).value.any { it.value == m } }
}

fun Hub.startNew() {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    val f = fresh.start() ?: return
    val how = f.picked.copy(model = f.picked.model ?: usualModel())
    viewModelScope.launch {
        val (id, why) = startChat(newSessionCmd(cwd = f.cwd, text = f.words, id = f.id, how = how))
        if (id == null) {
            fresh.failed(why)
            return@launch
        }
        savedPrompts.add(f.words)
        val since = fresh.opened()
        if (since.typed.isNotBlank()) setDraft(id, since.typed)
        if (since.stop) interrupt()
        val at = history.value.top.route
        move { it.without(NEW_ROUTE) }
        // You may have gone elsewhere meanwhile.
        if (at == NEW_ROUTE || at == CHAT_ROUTE) go(chatPlace(id))
    }
}
