package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.WAITING_ROUTE
import no.pradhan.agentview.nativeapp.chat.waiting.removedText
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.changeQueuedCmd
import no.pradhan.agentview.nativeapp.net.requeueCmd
import no.pradhan.agentview.nativeapp.net.unqueueAllCmd

private const val ANSWER_WAIT_MS = 5_000L

fun Hub.openWaiting(chat: String) = go(Place(WAITING_ROUTE, chat))

// Takes waiting messages out of the chat, also those that never left the phone, and says so with Undo. What the agent
// had read by then stays.
fun Hub.removeWaiting(ids: List<String>, chat: String, done: () -> Unit = {}) {
    if (!writes.allowed()) return done()
    val here = outbox.items.value.filter { it.id in ids }
    here.forEach { outbox.cancel(it.id) }
    val there = ids - here.map { it.id }.toSet()
    viewModelScope.launch {
        val why = if (there.isEmpty()) null else send(unqueueAllCmd(there), chat)
        val gone = if (why == null) taken(there, chat) else emptyList()
        val count = here.size + gone.size
        if (why != null) notify(why) else if (count == 0) notify("The chat had already read it")
        if (count > 0) undoable.tryEmit(Undoable(removedText(count)) { bringBack(here, gone, chat) })
        done()
    }
}

private fun Hub.bringBack(here: List<Queued>, gone: List<String>, chat: String) {
    outbox.bringBack(here)
    if (here.isNotEmpty() && connected.value) flushOutbox()
    if (gone.isNotEmpty()) post(requeueCmd(gone), chat)
}

// Which of them the agent had not read. The answer can be here before the event that says so.
private suspend fun Hub.taken(ids: List<String>, chat: String): List<String> {
    if (ids.isEmpty()) return ids
    val after = withTimeoutOrNull(ANSWER_WAIT_MS) {
        store.state.first { s -> s.shownId != chat || s.events.none { it.id in ids && it.queued } }
    } ?: store.state.value
    return if (after.shownId == chat) ids - after.events.map { it.id }.toSet() else ids
}

// Writes a waiting message anew where it stands. Returns why it was not sent.
internal suspend fun Hub.changeWaiting(id: String, text: String, chat: String): String? {
    val here = outbox.items.value.any { it.id == id }
    if (here) outbox.change(id) { it.copy(text = text) }
    val why = if (here) null else send(changeQueuedCmd(id, text), chat)
    if (!here && why == null) {
        withTimeoutOrNull(ANSWER_WAIT_MS) {
            store.state.first { s ->
                s.shownId != chat || s.events.none { it.id == id && it.queued && it.text != text }
            }
        }
    }
    return why
}
