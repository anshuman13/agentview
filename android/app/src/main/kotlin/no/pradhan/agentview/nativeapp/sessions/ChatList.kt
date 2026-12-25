package no.pradhan.agentview.nativeapp.sessions

// What the list on Sessions shows of all chats. The cases are in shared/fixtures/chat-list.json, which the desktop app
// also runs.

const val NEEDS_ROWS = 3

// The first few rows, and whether there are more behind the link under them.
data class Short<T>(val rows: List<T>, val more: Boolean)

fun <T> List<T>.short(limit: Int) = Short(take(limit), size > limit)

// Top to bottom. A chat is in one group, and one that needs you is in no other.
class ChatList(
    val needs: Short<SessionEntry>,
    val pinned: List<SessionEntry>,
    val working: List<SessionEntry>,
    val earlier: List<SessionEntry>
) {
    val empty = needs.rows.isEmpty() && pinned.isEmpty() && working.isEmpty() && earlier.isEmpty()
}

// Every chat that waits for you, longest first. One you put off is not among them.
fun SessionGroups.waiting() = needs.filter { it.state == ChatState.Needs }

fun chatList(groups: SessionGroups): ChatList {
    val waiting = groups.waiting()
    val waits = waiting.mapTo(HashSet()) { it.key }
    val rows = withBuilds(groups.all.filter { it.key !in waits }).sortedByDescending { it.at }
    val (pinned, others) = rows.partition { it.pinned }
    val (working, earlier) = others.partition { it.mark() == ChatState.Running }
    return ChatList(waiting.short(NEEDS_ROWS), pinned, working, earlier)
}

// What the row of a chat says about it and the builds under it: what asks most of you first. A failed one says so also
// after you have seen it.
fun SessionEntry.mark(): ChatState? =
    (listOf(this) + builds).mapNotNull { it.chat.needsState() }.minByOrNull { MARKS.indexOf(it) }

private val MARKS =
    listOf(ChatState.Needs, ChatState.Later, ChatState.Failed, ChatState.Running, ChatState.Done)
