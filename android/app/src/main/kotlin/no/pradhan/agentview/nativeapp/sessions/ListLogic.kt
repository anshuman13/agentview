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
    val pinned: Boolean = false,
    // The session of the chat that started it, and the builds it started that have a state.
    val startedBy: String? = null,
    val builds: List<SessionEntry> = emptyList()
) {
    val key get() = (if (open) "o-" else "s-") + chat.id
    val sessionId get() = row?.sessionId ?: chat.sessionId
    val place get() = folderName(project)
    val at get() = maxOf(chat.lastActive, row?.lastModified ?: 0)

    // Of the chat or of a build under it.
    val used get() = maxOf(at, builds.maxOfOrNull { it.at } ?: 0)
    val busy get() = open && (chat.running || chat.pending > 0 || chat.later != null)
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
// ones first, then the newest.
fun sessionGroups(live: List<LiveChat>, ws: Workspace): SessionGroups {
    val rows = rowsById(ws.saved)
    val pins = rowPins(ws, rows).toSet()
    val openIds = live.mapTo(HashSet()) { it.id }
    val buildOf = buildOfLive(ws.saved)
    fun entry(c: LiveChat, state: ChatState?): SessionEntry {
        val row = c.sessionId?.let { rows[it] } ?: c.firstSession?.let { rows[it] }
        val by = if (row == null) buildOf(c) else null
        val project = folderKey(c.cwd, ws.repos, ws.trees)
        val pinned = (row?.sessionId ?: c.sessionId) in pins
        return SessionEntry(c, c.id in openIds, state, row, by != null, project, pinned, by ?: c.spawnedBy)
    }
    val marked = needsYou(everyChat(live, ws.saved)).map { entry(it.chat, it.state) }
    val shown = marked.mapTo(HashSet()) { it.chat.id }
    val covered = marked.mapNotNullTo(HashSet()) { it.row?.sessionId }
    val quiet = live.filter { it.id !in shown }.sortedByDescending { it.lastActive }.map { entry(it, null) }
        .filter { !it.build && it.row?.sessionId !in covered }.distinctBy { it.sessionId ?: it.chat.id }
    quiet.mapNotNullTo(covered) { it.row?.sessionId }
    val closed = ws.saved.filter { it.sessionId !in covered }.map { entry(it.closed(), null) }
    val earlier = (quiet + closed).sortedByDescending { it.at }.distinctBy { it.chat.sessionId ?: it.chat.id }
    val states = marked.groupBy { it.state }
    fun of(vararg s: ChatState) = s.flatMap { states[it].orEmpty() }
    return SessionGroups(
        of(ChatState.Needs, ChatState.Later),
        of(ChatState.Running),
        of(ChatState.Failed, ChatState.Done),
        earlier.filter { it.pinned } + earlier.filter { !it.pinned }
    )
}

// Each build moves under the chat that started it, or the one that started that. Without its chat it has its own row.
internal fun withBuilds(rows: List<SessionEntry>): List<SessionEntry> {
    val bySession = HashMap<String, SessionEntry>()
    for (e in rows) {
        val ids = e.row?.ownIds().orEmpty() + listOfNotNull(e.sessionId, e.chat.sessionId, e.chat.firstSession)
        ids.forEach { bySession.putIfAbsent(it, e) }
    }
    fun host(e: SessionEntry): SessionEntry? {
        val seen = mutableSetOf(e.key)
        var at = e
        while (true) {
            val up = at.startedBy?.let(bySession::get)?.takeIf { seen.add(it.key) } ?: break
            at = up
        }
        return at.takeIf { it !== e }
    }
    val hosts = rows.associate { it.key to host(it) }
    val under = rows.filter { hosts[it.key] != null }.groupBy { hosts.getValue(it.key)!!.key }
    return rows.filter { hosts[it.key] == null }.map { it.copy(builds = under[it.key].orEmpty()) }
}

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
