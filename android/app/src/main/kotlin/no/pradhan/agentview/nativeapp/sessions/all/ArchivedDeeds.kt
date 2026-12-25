package no.pradhan.agentview.nativeapp.sessions.all

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deleteChats
import no.pradhan.agentview.nativeapp.app.hub.loadBin
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.restoreChats
import no.pradhan.agentview.nativeapp.app.hub.unmerged
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import no.pradhan.agentview.nativeapp.ui.plural

// Delete for good, waiting for your answer. Without ids it is about every archived chat.
class Asked(val ids: List<String>?, val unmerged: List<String>)

class Undone(val why: String, val retry: () -> Unit)

// Restores and deletes archived chats, one or several at once. The hub keeps it, so what fails is still told after you
// opened a chat meanwhile.
class ArchivedDeeds(private val hub: Hub) {
    // The chats you ticked; null while you are not picking.
    var picked by mutableStateOf<List<String>?>(null)
    var question by mutableStateOf<Asked?>(null)

    // What it is doing to the chats now.
    var busy by mutableStateOf<String?>(null)
        private set
    var failed by mutableStateOf<Undone?>(null)

    fun pick(id: String) {
        val now = picked.orEmpty()
        picked = if (id in now) now - id else now + id
    }

    fun restore(ids: List<String>) {
        val chats = plural(ids.size, "chat")
        val done = if (ids.size == 1) "The chat is back in its project" else "$chats are back in their projects"
        run("Restoring $chats", { restore(ids) }) {
            hub.restoreChats(ids)
            ended(ids, done)
        }
    }

    // Looks for unmerged work first, so that the question can name it. agreed are the chats you said may go with it.
    fun delete(ids: List<String>?, agreed: List<String>? = null) {
        run("Looking for work that is not merged", { delete(ids, agreed) }) {
            val unmerged = hub.unmerged(ids)
            if (agreed != null && agreed.containsAll(unmerged)) {
                deleteNow(ids, unmerged)
            } else {
                question = Asked(ids, unmerged)
            }
        }
    }

    fun answer(yes: Boolean) {
        val asked = question ?: return
        question = null
        if (yes) run(null, { delete(asked.ids, asked.unmerged) }) { deleteNow(asked.ids, asked.unmerged) }
    }

    private suspend fun deleteNow(ids: List<String>?, unmerged: List<String>) {
        busy = if (ids == null) "Deleting all archived chats" else "Deleting ${plural(ids.size, "chat")}"
        hub.deleteChats(ids, unmerged.isNotEmpty())
        // Without any left the page itself says so.
        val done = when (ids?.size) {
            null -> null
            1 -> "The chat is deleted"
            else -> "${plural(ids.size, "chat")} are deleted"
        }
        ended(ids, done)
    }

    private fun ended(ids: List<String>?, done: String?) {
        hub.bin.value = if (ids == null) emptyList() else hub.bin.value?.filterNot { it.sessionId in ids }
        picked = null
        done?.let { hub.notify(it) }
    }

    // The lists are read again also when it failed: a part of the chats can be done.
    private fun run(doing: String?, retry: () -> Unit, block: suspend () -> Unit) {
        if (hub.readOnly || busy != null) return
        failed = null
        busy = doing.orEmpty()
        hub.viewModelScope.launch {
            attempt { block() }.onFailure { failed = Undone(loadErrorText(it.message.orEmpty()), retry) }
            busy = null
            if (question == null) {
                hub.refreshWorkspace(force = true)
                hub.loadBin()
            }
        }
    }
}
