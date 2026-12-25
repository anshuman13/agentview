package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.composer.Reply
import no.pradhan.agentview.nativeapp.chat.composer.joinMarks
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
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
import no.pradhan.agentview.nativeapp.net.reviewCmd
import no.pradhan.agentview.nativeapp.net.rewindCmd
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
import no.pradhan.agentview.nativeapp.net.unqueueCmd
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
    if (group != "openrouter" && model != null) setLastModel(group, model)
    val sent = if (group == "openrouter") {
        model
    } else {
        (
            model ?: lastModel(group).takeIf {
                fork == null
            }
            )?.takeIf { m -> modelsOf(group).value.any { it.value == m } }
    }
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

// Fork from here: a new chat holding this one up to and with the reply, with an optional
// prompt waiting in its composer.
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

fun Hub.quietCommand(body: String) { if (!readOnly) post(body, store.wanted) }

fun Hub.closeChat(id: String) = post(closeCmd(id), id)

fun Hub.resume(chat: String) = post(steerCmd("continue", UUID.randomUUID().toString()), chat)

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
    if (!readOnly && (!_connected.value || outbox.items.value.isNotEmpty())) {
        if (!outbox.add(Queued(id, chat, t, steer, System.currentTimeMillis(), voice))) {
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
    val stops = running && q.steer
    val err = trySend(if (stops) steerCmd(q.text, q.id) else promptCmd(q.text, running, q.id, q.voice), q.chat)
    if (err == null) {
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

fun Hub.interrupt() = post(interruptCmd(), store.wanted)

fun Hub.runControl(run: ChatRun, op: String) {
    post(runCmd(run.id, op), store.wanted)
    if (op == "stop" && !readOnly) undoable.tryEmit(Undoable(stoppedText(run), null))
}

// Its box no longer asks why, and after the last answer it names the next chat that waits.
private fun Hub.answering(chat: String) {
    denied.update { it - chat }
    if (chat == store.wanted) answered.value = chat
}

fun Hub.answer(
    id: String,
    answers: Map<String, String>,
    chat: String? = null,
    done: ((Boolean) -> Unit)? = null
) {
    val to = chat ?: store.wanted
    answering(to)
    post(answerCmd(id, answers), to, done = done)
}

// The answers of a question card, which says itself why they were not sent. They are kept until they have arrived.
internal fun Hub.sendReplies(q: Pending.Question, replies: List<Reply>, chat: String?, done: (String?) -> Unit) {
    val to = chat ?: store.wanted
    if (readOnly) {
        notify(READ_ONLY_SENT)
        done(null)
        return
    }
    answering(to)
    val answers = q.questions.zip(replies) { ask, reply -> ask.question to reply.text(ask) }.toMap()
    viewModelScope.launch {
        val why = send(answerCmd(q.id, answers), to)
        if (why == null) keptReplies.forget(q)
        done(why)
    }
}

fun Hub.permission(
    id: String,
    allow: Boolean,
    always: Boolean = false,
    chat: String? = null,
    note: String = "",
    read: Boolean = false,
    changes: Boolean? = null,
    done: ((Boolean) -> Unit)? = null
) {
    val to = chat ?: store.wanted
    answering(to)
    post(permissionCmd(id, allow, always, note, read, changes), to, done = done)
}

// Puts a request off. What was filled in stays, and the card goes when the server has it.
internal fun Hub.later(id: String, until: Long, chat: String?) =
    post(laterCmd(id, until), chat ?: store.wanted) { ok -> if (ok) store.answerNow(null) }

// Denies at once; the chat's box then asks why, unless the note says it or it was not sent.
fun Hub.deny(id: String, chat: String? = null, note: String = "", done: (Boolean) -> Unit = {}) {
    val to = chat ?: store.wanted
    permission(id, false, chat = to, note = note) { ok ->
        if (!ok) denied.update { it - to }
        done(ok)
    }
    if (readOnly || note.isNotBlank()) return
    val open = store.state.value.let { s -> if (s.shownId == to) s.pending.map { it.id } else emptyList() }
    denied.update { it + (to to open.toSet()) }
}

fun Hub.allowBlocked(id: String) = post(allowBlockedCmd(id), store.wanted)

fun Hub.sendNow(id: String, chat: String, done: () -> Unit = {}) = post(sendNowCmd(id), chat) { done() }

// Takes a waiting message back. Its text returns to the box, unless the agent had read it by then.
fun Hub.takeBack(id: String, chat: String, text: String, done: () -> Unit = {}) = post(unqueueCmd(id), chat) { ok ->
    if (!ok || readOnly) return@post done()
    viewModelScope.launch {
        // The answer can be here before the event that says what came of it.
        val after = withTimeoutOrNull(TAKEN_BACK_WAIT_MS) {
            store.state.first { s -> s.shownId != chat || s.events.none { it.id == id && it.queued } }
        }
        val read = after?.shownId == chat && after.events.any { it.id == id }
        if (!read) backInBox(chat, text)
        done()
    }
}

// Takes back a message that never left the phone.
fun Hub.cancelUnsent(id: String, chat: String, text: String) {
    // Gone already when it was just sent.
    if (outbox.items.value.none { it.id == id }) return
    cancelQueued(id)
    backInBox(chat, text)
}

// In front of what is typed, with an empty line between them; the files of both stay.
private fun Hub.backInBox(chat: String, text: String) {
    val typed = splitMarks(draft(chat))
    val back = splitMarks(text)
    val body = listOf(back.body.trimEnd(), typed.body).filter(String::isNotBlank).joinToString("\n\n")
    setDraft(chat, joinMarks(body, back.marks + typed.marks))
    draftChanged.tryEmit(chat)
}

private const val TAKEN_BACK_WAIT_MS = 5_000L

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

fun Hub.review(id: String, action: String, file: String? = null, hunk: Int? = null) = post(
    reviewCmd(id, action, file, hunk),
    store.wanted
)

internal suspend fun Hub.send(body: String, chat: String): String? = trySend(body, chat)?.text

internal suspend fun Hub.trySend(body: String, chat: String): SendFailure? = try {
    api.post("/api/cmd?cid=$cid&client=phone", body, chat)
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
        val err = send(body, chat)
        if (err != null) notify(err)
        done?.invoke(err == null)
    }
}
