package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.lastModelKey
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.modelsKey
import no.pradhan.agentview.nativeapp.chat.parseModels
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SEARCH_RECENT_KEY
import no.pradhan.agentview.nativeapp.codex.SearchRecent
import no.pradhan.agentview.nativeapp.codex.autopilot.stoppedText
import no.pradhan.agentview.nativeapp.codex.encodeRecent
import no.pradhan.agentview.nativeapp.codex.meetings.encodeNotesPicks
import no.pradhan.agentview.nativeapp.codex.meetings.notesPickKey
import no.pradhan.agentview.nativeapp.codex.meetings.parseNotesPicks
import no.pradhan.agentview.nativeapp.codex.parseRecent
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.SendFailure
import no.pradhan.agentview.nativeapp.net.allowBlockedCmd
import no.pradhan.agentview.nativeapp.net.answerCmd
import no.pradhan.agentview.nativeapp.net.clearShellsCmd
import no.pradhan.agentview.nativeapp.net.closeCmd
import no.pradhan.agentview.nativeapp.net.contextUsageCmd
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.interruptCmd
import no.pradhan.agentview.nativeapp.net.newSessionCmd
import no.pradhan.agentview.nativeapp.net.permissionCmd
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.refusedStatus
import no.pradhan.agentview.nativeapp.net.retryCmd
import no.pradhan.agentview.nativeapp.net.reviewCmd
import no.pradhan.agentview.nativeapp.net.rewindCmd
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.net.sendNowCmd
import no.pradhan.agentview.nativeapp.net.setAccountCmd
import no.pradhan.agentview.nativeapp.net.setDirsCmd
import no.pradhan.agentview.nativeapp.net.setEffortCmd
import no.pradhan.agentview.nativeapp.net.setModeCmd
import no.pradhan.agentview.nativeapp.net.setModelCmd
import no.pradhan.agentview.nativeapp.net.setOutputStyleCmd
import no.pradhan.agentview.nativeapp.net.setReviewCmd
import no.pradhan.agentview.nativeapp.net.steerCmd
import no.pradhan.agentview.nativeapp.net.stopTaskCmd
import no.pradhan.agentview.nativeapp.net.triesKeepCmd
import no.pradhan.agentview.nativeapp.net.triesSendCmd
import no.pradhan.agentview.nativeapp.net.usageCmd
import no.pradhan.agentview.nativeapp.workspace.TermTab
import no.pradhan.agentview.nativeapp.workspace.parseTerms
import no.pradhan.agentview.nativeapp.workspace.termInput
import no.pradhan.agentview.nativeapp.workspace.wsOrigin
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID

fun Hub.modelsOf(group: String) = modelLists.getOrPut(group) {
    MutableStateFlow(parseModels(prefs.getString(modelsKey(group), null)))
}

fun Hub.lastModel(group: String) = prefs.getString(lastModelKey(group), null)

fun Hub.setLastModel(group: String, model: String) { prefs.edit().putString(lastModelKey(group), model).apply() }

private const val NOTES_PICKS_KEY = "codex.notesTemplatePicks"
private const val NORMAL_CLOSE = 1000

fun Hub.notesTemplatePicks() = parseNotesPicks(prefs.getString(NOTES_PICKS_KEY, null))

fun Hub.searchRecent() = parseRecent(prefs.getString(SEARCH_RECENT_KEY, null))

fun Hub.setSearchRecent(r: SearchRecent) { prefs.edit().putString(SEARCH_RECENT_KEY, encodeRecent(r)).apply() }

fun Hub.rememberNotesTemplate(m: Row, key: String) {
    prefs.edit().putString(NOTES_PICKS_KEY, encodeNotesPicks(notesTemplatePicks() + (notesPickKey(m) to key))).apply()
}

// A model is sent only when the provider's own list has it, so a Codex id never reaches a Claude chat or the reverse.
fun Hub.newChat(
    cwd: String? = null,
    model: String? = null,
    fork: String? = null,
    mode: String? = null,
    draft: String? = null,
    provider: String? = null,
    text: String? = null,
    onOpened: () -> Unit = {
    }
) {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    val group = modelGroup(provider ?: defaultProvider.value, providers.value)
    if (model != null) setLastModel(group, model)
    val sent = (
        model ?: lastModel(group).takeIf {
            fork == null
        }
        )?.takeIf { m -> modelsOf(group).value.any { it.value == m } }
    viewModelScope.launch {
        val first = text.takeIf { mode == null }
        val id = switchTo(newSessionCmd(cwd = cwd, model = sent, fork = fork, provider = provider, text = first))
        if (id == null) {
            notify("The chat did not open")
        } else {
            onOpened()
            if (mode != null) {
                post(setModeCmd(mode), id)
                if (text != null) submit(text, false) { notify("The message was not sent") }
            }
            if (draft != null) setDraft(id, draft)
            link.value = DeepLink(chat = id)
        }
    }
}

// Fork from here: a new chat holding this one up to and with the reply (web chatActions.ts forkReply), with an optional
// prompt waiting in its composer (web newChat.ts forkWithDraft).
fun Hub.forkReply(replyId: String, draft: String? = null) {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    viewModelScope.launch {
        val id = switchTo(newSessionCmd(upTo = replyId))
        if (id == null) {
            notify("The fork did not open")
        } else {
            if (draft != null) setDraft(id, draft)
            link.value = DeepLink(chat = id)
        }
    }
}

fun Hub.command(body: String) = post(body, store.wanted)

// A command a page sends on its own, skipped without a notice in a read-only check.
fun Hub.quietCommand(body: String) { if (!readOnly) post(body, store.wanted) }

fun Hub.closeChat(id: String) = post(closeCmd(id), id)

fun Hub.resume(chat: String) = post(steerCmd("continue", UUID.randomUUID().toString()), chat)

fun Hub.retryTurn(chat: String) = post(retryCmd(), chat)

// A message while Claude runs queues for its next step, or with `steer` stops it and sends now.
fun Hub.submit(text: String, steer: Boolean, saved: String = text, voice: Boolean = false, onLost: () -> Unit) {
    val t = text.trim()
    if (t.isEmpty()) return
    if (!readOnly) savedPrompts.add(saved.trim())
    val chat = store.wanted
    val running = store.state.value.let { s ->
        s.session?.running ?: s.live.firstOrNull { it.id == chat }?.running
    } == true
    val id = UUID.randomUUID().toString()
    if (!readOnly && (!_connected.value || outbox.items.value.isNotEmpty())) {
        if (!outbox.add(Queued(id, chat, t, steer, System.currentTimeMillis(), voice))) {
            notify("Too many unsent messages")
            onLost()
        } else if (_connected.value) flushOutbox()
        return
    }
    val body = when {
        running && steer -> {
            store.addLocal(chat, ChatEvent(id, "user", text = t, at = System.currentTimeMillis(), stopping = true))
            steerCmd(t, id)
        }
        else -> promptCmd(t, running, id, voice)
    }
    post(body, chat) { ok ->
        if (!ok) {
            if (steer && running) store.dropLocal(chat, id)
            onLost()
        }
    }
}

fun Hub.interrupt() = post(interruptCmd(), store.wanted)

fun Hub.runControl(run: ChatRun, op: String) {
    post(runCmd(run.id, op), store.wanted)
    if (op == "stop" && !readOnly) undoable.tryEmit(Undoable(stoppedText(run), null))
}

fun Hub.triesKeep(run: ChatRun, n: Int) = post(triesKeepCmd(run.id, n), store.wanted)
fun Hub.triesSend(run: ChatRun, text: String) = post(triesSendCmd(run.id, text), store.wanted)

fun Hub.answer(id: String, answers: Map<String, String>, chat: String? = null) = post(
    answerCmd(id, answers),
    chat ?: store.wanted
)

fun Hub.permission(id: String, allow: Boolean, always: Boolean = false, chat: String? = null) = post(
    permissionCmd(id, allow, always),
    chat ?: store.wanted
)

fun Hub.allowBlocked(id: String) = post(allowBlockedCmd(id), store.wanted)

fun Hub.sendNow(id: String) = post(sendNowCmd(id), store.wanted)

// Runs the command in the chat's last terminal, or a new one, and opens the Terminal page.
fun Hub.runInTerminal(cmd: String): Boolean {
    if (!writes.allowed()) return false
    write("Terminal unavailable") { typeInTerminal(cmd) }
    return true
}

internal suspend fun Hub.typeInTerminal(cmd: String) {
    val chat = pageChat
    val id = parseTerms(api.get("/api/terms", chat)).lastOrNull()?.id
        ?: protocolJson.decodeFromString<TermTab>(api.post("/api/terms", "", chat)).id
    client.newWebSocket(
        Request.Builder().url("${wsOrigin(origin.value)}/ws?term=${enc(id)}").build(),
        object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(termInput("$cmd\r"))
                webSocket.close(NORMAL_CLOSE, null)
            }
        }
    )
    link.value = DeepLink(page = "terminal", term = id)
}

fun Hub.rewind(id: String) = post(rewindCmd(id), store.wanted)

fun Hub.stopTask(toolUseId: String) = post(stopTaskCmd(toolUseId), store.wanted)
fun Hub.clearShells() = post(clearShellsCmd(), store.wanted)

fun Hub.setModel(model: String) {
    setLastModel(modelGroup(store.state.value.session?.provider, providers.value), model)
    post(setModelCmd(model), store.wanted)
}

fun Hub.setEffort(effort: String) = post(setEffortCmd(effort), store.wanted)
fun Hub.setOutputStyle(style: String) = post(setOutputStyleCmd(style), store.wanted)

fun Hub.setAccount(account: String) = post(setAccountCmd(account), store.wanted)

fun Hub.refreshUsage() = post(usageCmd(), store.wanted)

fun Hub.loadContextUsage() = post(contextUsageCmd(), store.wanted, viewing = true)

fun Hub.setMode(mode: String) = post(setModeCmd(mode), store.wanted)

fun Hub.setReview(on: Boolean) = post(setReviewCmd(on), store.wanted)

fun Hub.setDirs(dirs: List<String>) = post(setDirsCmd(dirs), store.wanted)

fun Hub.review(id: String, action: String, file: String? = null, hunk: Int? = null) = post(
    reviewCmd(id, action, file, hunk),
    store.wanted
)

internal suspend fun Hub.send(body: String, chat: String): String? = trySend(body, chat)?.text

internal suspend fun Hub.trySend(body: String, chat: String): SendFailure? = try {
    api.post("/api/cmd?cid=$cid&client=phone", body, chat)
    null
} catch (e: ApiError) {
    SendFailure(e.message ?: "Server said ${e.code}", refusedStatus(e.code))
} catch (e: Exception) {
    SendFailure("Not connected, that did not reach the server")
}

internal fun Hub.post(body: String, chat: String, viewing: Boolean = false, done: ((Boolean) -> Unit)? = null) {
    if (readOnly && !viewing) {
        notify(READ_ONLY_SENT)
        done?.invoke(true)
        return
    }
    viewModelScope.launch {
        val err = send(body, chat)
        if (err != null) notify(err)
        done?.invoke(err == null)
    }
}
