package no.pradhan.agentview.nativeapp.sessions

// What the list on Sessions shows of all chats. The cases are in shared/fixtures/chat-list.json, which the desktop app
// also runs.

const val NEEDS_ROWS = 3

// How many chats of a project show. All of them are on its page.
const val PROJECT_ROWS = 5

// The first few rows, and whether there are more behind the link under them.
data class Short<T>(val rows: List<T>, val more: Boolean)

fun <T> List<T>.short(limit: Int) = Short(take(limit), size > limit)

// Top to bottom. A chat is in one group, and one that needs you is in no other. The projects are those with more chats
// than show here.
class ChatList(
    val needs: Short<SessionEntry>,
    val pinned: List<SessionEntry>,
    val working: List<SessionEntry>,
    val earlier: List<SessionEntry>,
    val projects: List<String>
) {
    val empty = needs.rows.isEmpty() && pinned.isEmpty() && working.isEmpty() && earlier.isEmpty()
}

// Every chat that waits for you, longest first. One you put off is not among them.
fun SessionGroups.waiting() = needs.filter { it.state == ChatState.Needs }

fun chatList(groups: SessionGroups, now: Long): ChatList {
    val waiting = groups.waiting()
    val waits = waiting.mapTo(HashSet()) { it.key }
    val rest = withBuilds(groups.all.filter { it.key !in waits })
    val byProject = rest.groupBy { it.project }.entries.sortedByDescending { (_, chats) -> chats.maxOf { it.used } }
    val idle = byProject.filterIndexed { i, (_, chats) -> i >= FRESH && idle(chats, now) }.mapTo(HashSet()) { it.key }
    val shown = byProject.associate { (project, chats) -> project to projectRows(chats) }
    val rows = shown.flatMap { (project, short) ->
        short.rows.filter { project !in idle || it.pinned || it.mark() == ChatState.Failed }
    }.sortedByDescending { it.used }
    val (pinned, others) = rows.partition { it.pinned }
    val (working, earlier) = others.partition { it.mark() == ChatState.Running }
    val more = shown.filter { (project, short) -> short.more && project !in idle }.keys.toList()
    return ChatList(waiting.short(NEEDS_ROWS), pinned, working, earlier, more)
}

// The chats of one project that show: pinned first, then stopped, then the newest.
fun projectRows(chats: List<SessionEntry>): Short<SessionEntry> = chats.sortedWith(
    compareByDescending<SessionEntry> { it.pinned }
        .thenByDescending { it.mark() == ChatState.Failed }
        .thenByDescending { it.used }
).short(PROJECT_ROWS)

// A project with no open chat and nothing for two days only shows what is pinned or stopped, as a folded one does on
// the Mac. The two used last always show.
private const val FRESH = 2
private const val IDLE_MS = 2 * 86_400_000L

private fun idle(chats: List<SessionEntry>, now: Long) =
    chats.none { it.open } && now - chats.maxOf { it.used } > IDLE_MS

// Every chat of a project, the last used first.
fun SessionGroups.inProject(project: String) =
    withBuilds(all).filter { it.project == project }.sortedByDescending { it.at }

// What the row of a chat says about it and the builds under it: what asks most of you first. A failed one says so also
// after you have seen it.
fun SessionEntry.mark(): ChatState? =
    (listOf(this) + builds).mapNotNull { it.chat.needsState() }.minByOrNull { MARKS.indexOf(it) }

private val MARKS =
    listOf(ChatState.Needs, ChatState.Later, ChatState.Failed, ChatState.Running, ChatState.Done)
