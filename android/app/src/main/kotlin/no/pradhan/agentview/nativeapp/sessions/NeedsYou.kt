package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.ServerMessage

// shared/chat/needsYou.ts: what a chat says in every list and the order of what needs you. The cases are in
// shared/fixtures/needs-you.json. The states are in the order of the list.
enum class ChatState { Needs, Later, Failed, Done, Running }

fun LiveChat.needsState(): ChatState? {
    val build = run?.takeIf { it.kind == "build" }?.state
    return when {
        waits -> ChatState.Needs
        later != null -> ChatState.Later
        failed -> ChatState.Failed
        running || agents > 0 || commands > 0 || build == "running" -> ChatState.Running.takeIf { !stalled }
        // A paused build that does not need you goes on by itself, so it has not finished.
        unseen && build != "paused" -> ChatState.Done
        else -> null
    }
}

// The state the list has for it: a failed chat you have seen is left out.
fun LiveChat.listState() = needsState()?.takeIf { it != ChatState.Failed || unseen }

data class NeedsRow(val chat: LiveChat, val state: ChatState)

// The longest wait first and what you put off last, the soonest first, then the newest failed and finished ones, then
// running by title, so its rows do not move.
fun needsYou(chats: List<LiveChat>): List<NeedsRow> {
    val within = Comparator<NeedsRow> { a, b ->
        when (a.state) {
            ChatState.Needs -> a.chat.lastActive.compareTo(b.chat.lastActive)
            ChatState.Later -> compareValues(a.chat.later, b.chat.later)
            ChatState.Running -> a.chat.title.compareTo(b.chat.title)
            else -> b.chat.lastActive.compareTo(a.chat.lastActive)
        }
    }
    return chats.mapNotNull { c -> c.listState()?.let { NeedsRow(c, it) } }
        .sortedWith(compareBy<NeedsRow> { it.state }.then(within).thenBy { it.chat.id })
}

// A closed chat as the lists read it: only its marks are left. Its id is its row's session.
internal fun SavedSession.closed() = LiveChat(
    sessionId,
    title,
    cwd,
    lastActive = lastModified,
    last = summary,
    sessionId = sessionId,
    spawnedBy = spawnedBy,
    failed = failed,
    unseen = unseen
)

// Every chat and build once: the open ones, whose own marks win, then the closed ones that have a mark.
fun everyChat(live: List<LiveChat>, saved: List<SavedSession>): List<LiveChat> {
    val open = live.flatMapTo(HashSet()) { listOfNotNull(it.sessionId, it.firstSession) }
    return live + saved.flatMap { listOf(it) + it.folded }
        .filter { s -> (s.unseen || s.failed) && s.ownIds().none { it in open } }
        .map { it.closed() }
}

fun List<SavedSession>.withMark(m: ServerMessage.Seen): List<SavedSession> = map { s ->
    when {
        s.sessionId == m.sessionId -> s.copy(unseen = m.unseen, failed = m.failed)
        s.folded.any { it.sessionId == m.sessionId } -> s.copy(folded = s.folded.withMark(m))
        else -> s
    }
}

// The chat the line above the box names after the last answer in `here`: the first other one that waits. None while
// `here` itself still waits.
fun nextWaiting(chats: List<LiveChat>, here: String): LiveChat? {
    val waits = needsYou(chats).filter { it.state == ChatState.Needs }.map { it.chat }
    return if (waits.any { it.id == here }) null else waits.firstOrNull()
}
