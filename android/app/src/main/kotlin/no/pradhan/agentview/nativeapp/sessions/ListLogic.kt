package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession

// Needs you, as counts.json counts it: an open question or permission, or a run that stopped for you.
val LiveChat.waits get() = pending > 0 || run?.needsYou == true

// The chips over the Sessions list and over a project's page.
enum class StatusFilter(val label: String) {
    All("All"), Needs("Needs you"), Running("Running"), Done("Done");

    fun matches(s: ChatState?) = when (this) {
        All -> true
        Running -> s == ChatState.Running
        Needs -> s == ChatState.Needs || s == ChatState.Failed
        Done -> s == ChatState.Done
    }
}

// A chat's own state. One that is only marked because a build it started waits keeps its own: the build has a row.
fun ChatItem.ownState(
    saved: Map<String, SavedSession>,
    seen: Map<String, Long>,
    live: List<LiveChat> = emptyList()
): ChatState? {
    if (this.live?.waits == true) return ChatState.Needs
    val full = state(saved, seen, live)
    return if (full == ChatState.Needs) state(saved, seen) else full
}

// The parts of the Sessions list, top to bottom.
class SessionSections(
    val waiting: List<LiveChat>,
    val pinned: List<ChatItem>,
    val sections: List<Pair<String, List<ChatItem>>>,
    val projects: List<Pair<RepoGroup, List<ChatItem>>>
) {
    // Every chat of the list once, so a chip counts exactly the rows it opens.
    val chats = (
        waiting.map { ChatItem(it, null) } + pinned + sections.flatMap { it.second } + projects.flatMap { it.second }
        ).distinctBy { it.heldKey }

    // The chat at the very top; none when that is a folded project.
    fun first(open: (RepoGroup) -> Boolean): ChatItem? = waiting.firstOrNull()?.let { ChatItem(it, null) }
        ?: pinned.firstOrNull()
        ?: sections.firstOrNull()?.second?.firstOrNull()
        ?: projects.firstOrNull()?.takeIf { open(it.first) }?.second?.firstOrNull()
}

fun ResumeChat.isRow(row: ChatItem?) = when {
    row == null -> false
    liveId != null -> liveId == row.live?.id
    else -> sessionId != null && sessionId == (row.saved?.sessionId ?: row.live?.sessionId)
}
