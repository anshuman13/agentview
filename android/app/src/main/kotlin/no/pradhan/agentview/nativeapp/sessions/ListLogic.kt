package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession

// Needs you, as counts.json counts it: an open question or permission, or a run that stopped for you.
val LiveChat.waits get() = pending > 0 || run?.needsYou == true

// One row of Sessions. A closed chat is read as its marks (closed), and row is its saved row. A build has no row of its
// own there: it folds into the chat that started it, and shows here only while it has a state.
data class SessionEntry(
    val chat: LiveChat,
    val open: Boolean,
    val state: ChatState?,
    val row: SavedSession?,
    val build: Boolean,
    val project: String,
    val pinned: Boolean = false
) {
    val key get() = (if (open) "o-" else "s-") + chat.id
    val sessionId get() = row?.sessionId ?: chat.sessionId
    val place get() = folderName(project)
    val at get() = maxOf(chat.lastActive, row?.lastModified ?: 0)
    val busy get() = open && (chat.running || chat.pending > 0)

    // The same before and after a chat is opened, so its row keeps its place.
    val heldKey get() = chat.sessionId ?: chat.id
}

// The groups of Sessions, top to bottom. Every chat is in exactly one.
class SessionGroups(
    val needs: List<SessionEntry>,
    val working: List<SessionEntry>,
    val ready: List<SessionEntry>,
    val earlier: List<SessionEntry>
) {
    val all = needs + working + ready + earlier
}

// A chat with a state is where needsYou puts it, and a failed one is ready to look at. The rest is Earlier: pinned
// ones first, then the newest, in the order held (the heldKeys of the Earlier shown before) while the page is open.
fun sessionGroups(live: List<LiveChat>, ws: Workspace, held: List<String> = emptyList()): SessionGroups {
    val rows = rowsById(ws.saved)
    val pins = rowPins(ws, rows).toSet()
    val openIds = live.mapTo(HashSet()) { it.id }
    val buildOf = buildOfLive(ws.saved)
    fun entry(c: LiveChat, state: ChatState?): SessionEntry {
        val row = c.sessionId?.let { rows[it] } ?: c.firstSession?.let { rows[it] }
        val build = row == null && buildOf(c) != null
        val project = folderKey(c.cwd, ws.repos, ws.trees)
        return SessionEntry(c, c.id in openIds, state, row, build, project, (row?.sessionId ?: c.sessionId) in pins)
    }
    val marked = needsYou(everyChat(live, ws.saved)).map { entry(it.chat, it.state) }
    val shown = marked.mapTo(HashSet()) { it.chat.id }
    val covered = marked.mapNotNullTo(HashSet()) { it.row?.sessionId }
    val quiet = live.filter { it.id !in shown }.sortedByDescending { it.lastActive }.map { entry(it, null) }
        .filter { !it.build && it.row?.sessionId !in covered }.distinctBy { it.sessionId ?: it.chat.id }
    quiet.mapNotNullTo(covered) { it.row?.sessionId }
    val closed = ws.saved.filter { it.sessionId !in covered }.map { entry(it.closed(), null) }
    val byKey = (quiet + closed).sortedByDescending { it.at }.associateBy { it.heldKey }
    val keys = byKey.keys.toList()
    val earlier = heldOrder(held.withNew(keys), keys).map { byKey.getValue(it) }
    val states = marked.groupBy { it.state }
    fun of(vararg s: ChatState) = s.flatMap { states[it].orEmpty() }
    return SessionGroups(
        of(ChatState.Needs),
        of(ChatState.Running),
        of(ChatState.Failed, ChatState.Done),
        earlier.filter { it.pinned } + earlier.filter { !it.pinned }
    )
}

private const val SCREEN_ROWS = 8
private const val EARLIER_ROWS = 3

// How many of Earlier show at first: what fills the screen, and at least a few.
fun earlierRows(above: Int) = maxOf(EARLIER_ROWS, SCREEN_ROWS - above)

// The chats of a project (null for every one) that match the words, newest first. Nothing until one of them is given.
fun foundChats(groups: SessionGroups, query: String, project: String?): List<SessionEntry> {
    val words = queryWords(query)
    if (words.isEmpty() && project == null) return emptyList()
    return groups.all.filter { e ->
        (project == null || e.project == project) &&
            (words.isEmpty() || chatMatches(words, e.chat.title, e.row, e.place))
    }.sortedByDescending { it.at }
}

// The builds a chat started, that its own page and its row's menu open.
fun SessionEntry.hasBuilds(live: List<LiveChat>): Boolean {
    val ids = row?.ownIds() ?: listOfNotNull(chat.sessionId)
    return !row?.buildMembers.isNullOrEmpty() || live.any { c -> c.spawnedBy?.let { it in ids } == true }
}
