package no.pradhan.agentview.nativeapp.chat.find

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.net.ChatDay
import no.pradhan.agentview.nativeapp.net.FindHit

// The message to open. query: what to mark in it, null for the first one of a day.
class GoTo(val id: String, val at: Long, val query: String?)

private const val MIN_QUERY = 2

fun searches(query: String) = query.trim().length >= MIN_QUERY

// The hit after `at`, or before it. It goes on at the other end.
fun stepped(at: Int, count: Int, on: Boolean) = (if (on) at + 1 else at + count - 1) % count

// What Find holds of a chat: the words, the messages of the whole chat that have them, and the one the chat stands at.
@Stable
class ChatFind {
    var query by mutableStateOf("")

    // Null until the first answer. `of` is what they were found for.
    var hits by mutableStateOf<List<FindHit>?>(null)
        private set
    var of by mutableStateOf("")
        private set
    var failed by mutableStateOf(false)
        private set
    var days by mutableStateOf<List<ChatDay>?>(null)
    var daysFailed by mutableStateOf(false)
    var at by mutableStateOf<Int?>(null)

    // The part of the chat with the message did not load.
    var missed by mutableStateOf(false)

    fun took(query: String, got: Result<List<FindHit>>) {
        val was = at?.let { hits?.getOrNull(it)?.id }
        failed = got.isFailure
        hits = got.getOrNull()
        of = query
        at = hits?.indexOfFirst { it.id == was }?.takeIf { it >= 0 }
    }

    fun clear() {
        hits = null
        of = ""
        failed = false
        at = null
    }

    fun goTo(to: Int): GoTo? = hits?.getOrNull(to)?.let {
        at = to
        GoTo(it.id, it.at, of)
    }
}
