package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.ui.plural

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
    val busy get() = open && (chat.running || chat.pending > 0 || chat.later != null)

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
    val byKey = (quiet + closed).sortedByDescending { it.at }.associateBy { it.heldKey }
    val keys = byKey.keys.toList()
    val earlier = heldOrder(held.withNew(keys), keys).map { byKey.getValue(it) }
    val states = marked.groupBy { it.state }
    fun of(vararg s: ChatState) = s.flatMap { states[it].orEmpty() }
    return SessionGroups(
        of(ChatState.Needs, ChatState.Later),
        of(ChatState.Running),
        of(ChatState.Failed, ChatState.Done),
        earlier.filter { it.pinned } + earlier.filter { !it.pinned }
    )
}

// The chats of one project and of the repos named after it: "shop" has those of "shop-web". What needs you is first,
// then what works, what is ready and the rest. A build stands under the chat that started it.
class ProjectGroup(val key: String, val rows: List<SessionEntry>) {
    private val every = rows.flatMap { listOf(it) + it.builds }
    val name get() = folderName(key)
    val at = every.maxOf { it.at }
    val needs = every.any { it.state == ChatState.Needs }
    val works = every.any { it.state == ChatState.Running }

    // One with only a request you put off stays open too, so that it can be answered.
    val busy = needs || works || every.any { it.state == ChatState.Later }
    val ready = every.filter { it.state == ChatState.Done || it.state == ChatState.Failed }

    // How many rows show before "Show N more": all that have a state, and at least a few.
    val first = maxOf(FIRST_ROWS, rows.count { it.rank() < QUIET })
}

private const val FIRST_ROWS = 3
private const val QUIET = 4

private fun ChatState?.rank() = when (this) {
    ChatState.Needs -> 0
    ChatState.Later -> 1
    ChatState.Running -> 2
    ChatState.Failed, ChatState.Done -> QUIET - 1
    null -> QUIET
}

private fun SessionEntry.rank() = minOf(state.rank(), builds.minOfOrNull { it.state.rank() } ?: QUIET)

// The projects with chats. The one that needs you comes first, then those at work, then the newest; while the page is
// open they keep the order held, except that one that needs you still goes first.
fun projectGroups(groups: SessionGroups, repos: List<Repo>, held: List<String> = emptyList()): List<ProjectGroup> {
    val rows = withBuilds(groups.all)
    val known = repos.map { it.cwd } + rows.map { it.project }
    val family = known.distinct().associateWith { familyOf(it, known) }
    val all = rows.groupBy { family.getValue(it.project) }.map { (key, list) ->
        ProjectGroup(key, list.sortedBy { it.rank() })
    }.sortedByDescending { it.at }.sortedByDescending { it.busy }
    val byKey = all.associateBy { it.key }
    val keys = all.map { it.key }
    return heldOrder(held.withNew(keys), keys).map(byKey::getValue).sortedByDescending { it.needs }
}

// The shortest project this one is named after, in the same folder; itself when there is none.
private fun familyOf(project: String, known: List<String>) =
    known.filter { project.startsWith("$it-") }.minByOrNull { it.length } ?: project

// Each build moves under the chat that started it, or the one that started that. Without its chat it has its own row.
private fun withBuilds(rows: List<SessionEntry>): List<SessionEntry> {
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

// The line over the projects: "1 needs you · 2 working · 3 ready", without what there is none of.
fun countsLine(groups: SessionGroups): List<Pair<ChatState, String>> {
    val needs = groups.needs.count { it.state == ChatState.Needs }
    return listOf(
        ChatState.Needs to (needs to if (needs == 1) "needs you" else "need you"),
        ChatState.Running to (groups.working.size to "working"),
        ChatState.Done to (groups.ready.size to "ready")
    ).filter { it.second.first > 0 }.map { (state, n) -> state to "${n.first} ${n.second}" }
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

// "2 builds": every build the chat started, also those without a state, which have no row under it.
fun SessionEntry.buildsLine(): String? {
    val listed = row?.buildMembers.orEmpty()
    val n = row?.folded.orEmpty().size + builds.count { it.sessionId !in listed && it.chat.firstSession !in listed }
    return if (n > 0) plural(n, "build") else null
}

// The builds a chat started, that its own page and its row's menu open.
fun SessionEntry.hasBuilds(live: List<LiveChat>): Boolean {
    val ids = row?.ownIds() ?: listOfNotNull(chat.sessionId)
    return !row?.buildMembers.isNullOrEmpty() || live.any { c -> c.spawnedBy?.let { it in ids } == true }
}
