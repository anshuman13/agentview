package no.pradhan.agentview.nativeapp.chat.chats

import no.pradhan.agentview.nativeapp.chat.later.laterRow
import no.pradhan.agentview.nativeapp.chat.runningText
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.NeedsRow
import no.pradhan.agentview.nativeapp.sessions.metaLine

val NeedsRow.id get() = chat.id

val ChatState.group get() = when (this) {
    ChatState.Needs, ChatState.Later -> "Needs you"
    ChatState.Failed -> "Failed"
    ChatState.Done -> "Finished since you looked"
    ChatState.Running -> "Running"
}

// What the chat asks, did or does now, with its progress.
fun NeedsRow.line(): String = when (state) {
    ChatState.Needs -> chat.ask ?: chat.run?.line ?: chat.run?.why.orEmpty()
    ChatState.Later -> laterRow(chat.later ?: 0, System.currentTimeMillis())
    ChatState.Failed, ChatState.Done -> chat.last.orEmpty()
    ChatState.Running -> metaLine(progress(chat), doing(chat))
}

// How far it is, else what it does now.
fun LiveChat.workLine(): String = progress(this) ?: doing(this)

private fun progress(c: LiveChat): String? =
    c.run?.progress?.let { "$it done" } ?: c.todos?.let { "${it.done} of ${it.total} done" }

private fun doing(c: LiveChat): String = c.now?.text?.ifBlank { null } ?: agentsOr(c)

private fun agentsOr(c: LiveChat): String {
    val agent = c.agentList.firstOrNull { it.description.isNotEmpty() } ?: return runningText(c)
    val more = c.agentList.size - 1
    return if (more > 0) "${agent.description}, $more more" else agent.description
}

// The chats that swipes went through, in order, and the one they ended on. It keeps a chat that left the rows because
// it was read or answered, so the next swipe goes on instead of starting over.
data class ChatTrail(val ids: List<String> = emptyList(), val at: String? = null)

// Where a swipe on the title of `shown` goes, null without another chat: along the trail, else to the first (next) or
// last (previous) row not on it, and from the top once every row was shown.
fun stepChat(trail: ChatTrail, shown: String, rows: List<String>, open: Set<String>, next: Boolean): ChatTrail? {
    val ids = if (trail.at == shown) trail.ids.filter { it == shown || it in open } else listOf(shown)
    val seen = ids.getOrNull(ids.indexOf(shown) + if (next) 1 else -1)
    if (seen != null) return ChatTrail(ids, seen)
    val fresh = rows.filter { it !in ids }
    val kept = if (fresh.isEmpty()) listOf(shown) else ids
    val left = fresh.ifEmpty { rows - shown }
    val to = if (next) left.firstOrNull() else left.lastOrNull()
    return to?.let { ChatTrail(if (next) kept + it else listOf(it) + kept, it) }
}
