package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.NEW_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.chat.composer.NEW_BOX
import no.pradhan.agentview.nativeapp.chat.composer.NEXT_BOX
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.start.projectsByUse
import no.pradhan.agentview.nativeapp.net.FolderList
import no.pradhan.agentview.nativeapp.net.NewChatInfo
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.newSessionCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.folderKey

internal fun Hub.projects() = projectsByUse(store.state.value.live, workspace.value)

// Opens the page of a new chat, in `project` when one is given. No chat is made before its Start.
fun Hub.openNew(
    project: String? = null,
    from: String? = store.state.value.session?.cwd,
    text: ((String?) -> String)? = null
) {
    val ws = workspace.value
    val here = from?.ifEmpty { null }?.let { folderKey(it, ws.repos, ws.trees) }
    fresh.open(project, here ?: projects().firstOrNull()?.cwd, text)
    go(Place(NEW_ROUTE))
}

// The folders in one, or in the home folder of the Mac.
internal suspend fun Hub.readFolders(path: String): FolderList =
    protocolJson.decodeFromString(api.get("/api/folders?path=${enc(path)}"))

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
        fresh.uncovered()
        if (id == null) {
            boxFiles.move(NEXT_BOX, NEW_BOX)
            fresh.failed(why)
            return@launch
        }
        savedPrompts.add(f.words)
        boxFiles.move(NEXT_BOX, id)
        val since = fresh.opened()
        boxFiles.sent(NEW_BOX)
        if (since.typed.isNotBlank()) setDraft(id, since.typed)
        if (since.stop) interrupt()
        val at = history.value.top.route
        move { it.without(NEW_ROUTE) }
        // You may have gone elsewhere meanwhile.
        if (at == NEW_ROUTE || at == CHAT_ROUTE) go(chatPlace(id))
    }
}
