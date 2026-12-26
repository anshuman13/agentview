package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.share.sendShared
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.composer.Reply
import no.pradhan.agentview.nativeapp.chat.composer.answeredLine
import no.pradhan.agentview.nativeapp.chat.composer.decidedLine
import no.pradhan.agentview.nativeapp.chat.lastModelKey
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.modelsKey
import no.pradhan.agentview.nativeapp.chat.parseModels
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.autopilot.stoppedText
import no.pradhan.agentview.nativeapp.codex.meetings.encodeNotesPicks
import no.pradhan.agentview.nativeapp.codex.meetings.notesPickKey
import no.pradhan.agentview.nativeapp.codex.meetings.parseNotesPicks
import no.pradhan.agentview.nativeapp.codex.search.SEARCH_RECENT_KEY
import no.pradhan.agentview.nativeapp.codex.search.SearchRecent
import no.pradhan.agentview.nativeapp.codex.search.encodeRecent
import no.pradhan.agentview.nativeapp.codex.search.parseRecent
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.SendFailure
import no.pradhan.agentview.nativeapp.net.allowBlockedCmd
import no.pradhan.agentview.nativeapp.net.answerCmd
import no.pradhan.agentview.nativeapp.net.closeCmd
import no.pradhan.agentview.nativeapp.net.contextUsageCmd
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.interruptCmd
import no.pradhan.agentview.nativeapp.net.laterCmd
import no.pradhan.agentview.nativeapp.net.newSessionCmd
import no.pradhan.agentview.nativeapp.net.permissionCmd
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.retryCmd
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.net.sendFailure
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
fun Hub.newChat(cwd: String? = null, text: String? = null) {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    val group = modelGroup(defaultProvider.value, providers.value)
    val model = lastModel(group)?.takeIf { m -> group != "openrouter" && modelsOf(group).value.any { it.value == m } }
    viewModelScope.launch {
        val id = switchTo(newSessionCmd(cwd = cwd, model = model, text = text))
        if (id == null) notify("The chat did not open") else link.value = DeepLink(chat = id)
    }
}

// A new chat with everything of this one up to and with the reply, and the cursor in its box.
fun Hub.goOnFrom(replyId: String) {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    viewModelScope.launch {
        val id = switchTo(newSessionCmd(upTo = replyId))
        if (id == null) return@launch notify("The new chat did not open")
        focusOnOpen.value = id
        link.value = DeepLink(chat = id)
    }
}

fun Hub.command(body: String) = post(body, store.wanted)

fun Hub.quietCommand(body: String) { if (!readOnly) post(body, store.wanted) }

fun Hub.closeChat(id: String) {
    if (!readOnly) answers.drop(id)
    post(closeCmd(id), id)
}

fun Hub.retryTurn(chat: String) = post(retryCmd(), chat)

fun Hub.submit(text: String, steer: Boolean, saved: String = text, voice: Boolean = false, onLost: () -> Unit) {
    val t = text.trim()
    if (t.isEmpty()) return
    if (!readOnly) savedPrompts.add(saved.trim())
    val chat = store.wanted
    denied.update { it - chat }
    // Shows the message and its answer instead of the build's tasks.
    showTranscript(chat)
    val running = store.state.value.let { s ->
        s.session?.running ?: s.live.firstOrNull { it.id == chat }?.running
    } == true
    val id = UUID.randomUUID().toString()
    if (!readOnly && (!_connected.value || outbox.waits(origin.value))) {
        if (!outbox.add(Queued(id, chat, t, steer, System.currentTimeMillis(), voice, origin.value))) {
            notify("Too many unsent messages")
            onLost()
        } else if (_connected.value) flushOutbox()
        return
    }
    val stops = running && steer
    if (!readOnly) store.send(chat, drawnPrompt(id, t, running, stops, voice))
    post(if (stops) steerCmd(t, id) else promptCmd(t, running, id, voice), chat) { ok ->
        if (ok) {
            store.sent(id)
        } else {
            store.unsend(id)
            onLost()
        }
    }
}

internal suspend fun Hub.sendQueued(q: Queued): SendFailure? {
    val running = store.state.value.let { s ->
        (if (s.shownId == q.chat) s.session?.running else null) ?: s.live.firstOrNull { it.id == q.chat }?.running
    } == true
    answers.sendNow(q.chat)
    if (q.shared) return sendShared(q, running)
    val stops = running && q.steer
    val err = trySend(if (stops) steerCmd(q.text, q.id) else promptCmd(q.text, running, q.id, q.voice), q.chat)
    // Another Mac can be in use by now, and its chats are not this one's.
    if (err == null && q.mac == origin.value) {
        // Its row leaves the outbox now, and the server's event may still be on its way.
        store.send(q.chat, drawnPrompt(q.id, q.text, running, stops, q.voice))
        store.sent(q.id)
    }
    return err
}

// A prompt as it shows until the server's event replaces it.
internal fun drawnPrompt(id: String, text: String, running: Boolean, stops: Boolean, voice: Boolean) = ChatEvent(
    id,
    "user",
    text = text,
    at = System.currentTimeMillis(),
    stopping = stops,
    queued = running && !stops,
    midTurn = running && !stops,
    voice = voice
)

fun Hub.interrupt() {
    if (!readOnly) answers.drop(store.wanted)
    post(interruptCmd(), store.wanted)
}

fun Hub.runControl(run: ChatRun, op: String) {
    post(runCmd(run.id, op), store.wanted)
    if (op == "stop" && !readOnly) undoable.tryEmit(Undoable(stoppedText(run), null))
}

fun Hub.answer(id: String, replies: Map<String, String>, chat: String? = null, does: HeldDoes = HeldDoes()) =
    holdAnswer(id, chat ?: store.wanted, answeredLine(replies.values), answerCmd(id, replies), does = does)

// The answers of a question card, which says itself why they were not sent. They are kept until they have arrived.
internal fun Hub.sendReplies(q: Pending.Question, replies: List<Reply>, chat: String?) {
    val answers = q.questions.zip(replies) { ask, reply -> ask.question to reply.text(ask) }.toMap()
    answer(q.id, answers, chat, HeldDoes(quiet = true) { keptReplies.forget(q) })
}

fun Hub.permission(
    p: Pending.Permission,
    allow: Boolean,
    always: Boolean = false,
    chat: String? = null,
    note: String = "",
    read: Boolean = false,
    changes: Boolean? = null,
    does: HeldDoes = HeldDoes()
) = holdAnswer(
    p.id,
    chat ?: store.wanted,
    decidedLine(p.toolName, p.title, allow, always),
    permissionCmd(p.id, allow, always, note, read, changes),
    does = does
)

// Allows it and changes the chat's mode with it.
fun Hub.allowInMode(p: Pending.Permission, mode: String) = holdAnswer(
    p.id,
    store.wanted,
    decidedLine(p.toolName, p.title, true),
    setModeCmd(mode),
    permissionCmd(p.id, true, read = p.readFirst)
)

// Puts a request off. What was filled in stays, and the card goes when the server has it.
internal fun Hub.later(id: String, until: Long, chat: String?) =
    post(laterCmd(id, until), chat ?: store.wanted) { ok -> if (ok) store.answerNow(null) }

// The chat's box then asks why, unless the note says it.
fun Hub.deny(p: Pending.Permission, chat: String? = null, note: String = "", sent: () -> Unit = {}) =
    denyHeld(p.id, chat ?: store.wanted, decidedLine(p.toolName, p.title, false), note, sent)

internal fun Hub.denyHeld(id: String, chat: String, line: String, note: String = "", sent: () -> Unit = {}) {
    if (answers.of(id) != null) return
    val back = { denied.update { it - chat } }
    holdAnswer(id, chat, line, permissionCmd(id, false, note = note), does = HeldDoes(back = back, sent = sent))
    if (readOnly || note.isNotBlank()) return
    val open = store.state.value.let { s -> if (s.shownId == chat) s.pending.map { it.id } else emptyList() }
    denied.update { it + (chat to open.toSet()) }
}

// The commands of one answer go out once its Undo is over. Its box no longer asks why, and after the last answer it
// names the next chat that waits.
internal fun Hub.holdAnswer(
    id: String,
    chat: String,
    line: String,
    vararg cmds: String,
    does: HeldDoes = HeldDoes()
) {
    if (readOnly) return notify(READ_ONLY_SENT)
    if (answers.of(id) != null) return
    denied.update { it - chat }
    if (chat == store.wanted) answered.value = chat
    val send = holdOn(origin.value, client) { api -> for (c in cmds) api.post(cmdRoute, c, chat) }
    answers.hold(id, chat, line, send, does)
}

private val Hub.cmdRoute get() = "/api/cmd?cid=$cid&client=phone"

fun Hub.allowBlocked(id: String) = post(allowBlockedCmd(id), store.wanted)

fun Hub.sendNow(id: String, chat: String, done: () -> Unit = {}) = post(sendNowCmd(id), chat) { done() }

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

fun Hub.stopTask(toolUseId: String) = post(stopTaskCmd(toolUseId), store.wanted)

// OpenRouter's models are for one chat: new chats use the one picked in Settings.
fun Hub.setModel(model: String) {
    val group = modelGroup(store.state.value.session?.provider, providers.value)
    if (group != "openrouter") setLastModel(group, model)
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

internal suspend fun Hub.send(body: String, chat: String): String? = trySend(body, chat)?.text

internal suspend fun Hub.trySend(body: String, chat: String): SendFailure? = try {
    api.post(cmdRoute, body, chat)
    null
} catch (e: Exception) {
    sendFailure(e)
}

internal fun Hub.post(body: String, chat: String, viewing: Boolean = false, done: ((Boolean) -> Unit)? = null) {
    if (readOnly && !viewing) {
        notify(READ_ONLY_SENT)
        done?.invoke(true)
        return
    }
    viewModelScope.launch {
        if (!viewing) answers.sendNow(chat)
        val err = send(body, chat)
        if (err != null) notify(err)
        done?.invoke(err == null)
    }
}
