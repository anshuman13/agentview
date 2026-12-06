package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.RepoChoice
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.net.LiveChat
import java.util.Calendar

// web/src/sessions/pickers/folders.ts: the grouping, state and search logic of the sessions list.

@Serializable
data class SavedSession(
    val sessionId: String,
    val title: String = "",
    val cwd: String = "",
    val gitBranch: String? = null,
    val lastModified: Long = 0,
    val firstPrompt: String? = null,
    val summary: String? = null,
    val provider: String? = null,
    val parentId: String? = null,
    val via: String? = null,
    val startedAt: Long? = null,
    val spawnedBy: String? = null,
    val nestedIn: String? = null,
    val section: String? = null,
    val subs: String? = null,
    val members: List<String>? = null,
    val buildMembers: List<String>? = null,
)

// web groupChats: one row per chat, the root session with the group's last activity, the count label and every member id when it has sub-chats
// or builds. buildMembers are the sessions of the builds started from the chat; the row never opens them.
fun groupChats(
    saved: List<SavedSession>
) = groupSessions(saved).map { r ->
    if (r.count > 0 || r.builds > 0) {
        r.root.copy(
            lastModified = r.lastModified,
            subs = r.label,
            members = r.members,
            buildMembers = r.buildMembers.ifEmpty {
                null
            }
        )
    } else {
        r.root
    }
}

// The row id of each listed build session, so an open build chat folds into the row of the chat that started it.
fun buildRows(saved: List<SavedSession>): Map<String, String> = saved.flatMap { s ->
    s.buildMembers.orEmpty().map {
        it to s.sessionId
    }
}.toMap()

// A chat between sessions (build task, /clear) has no saved current session yet: its first session places it.
fun Map<String, String>.buildOf(c: LiveChat) = c.sessionId?.let { this[it] } ?: c.firstSession?.let { this[it] }

fun SavedSession.ownIds() = members ?: listOf(sessionId)

// web buildOfLive: the row an open build chat folds into, by its saved session, else by the chat that started it while it has none.
fun buildOfLive(saved: List<SavedSession>): (LiveChat) -> String? {
    val builds = buildRows(saved)
    val rows = saved.flatMap { s -> s.ownIds().map { it to s.sessionId } }.toMap()
    return { c -> builds.buildOf(c) ?: c.spawnedBy?.let { rows[it] ?: builds[it] } }
}

// web unlistedBuild: an open build chat whose session is not in the saved list yet, so its row cannot fold under the chat that started it.
fun unlistedBuild(live: List<LiveChat>, saved: List<SavedSession>) = live.any { c ->
    c.spawnedBy != null && c.sessionId != null && saved.none {
        it.sessionId == c.sessionId || c.sessionId in it.members.orEmpty() || c.sessionId in it.buildMembers.orEmpty()
    }
}

// Needs you or Running when an open build chat of the row is.
// own: the row's sessions, which place a build chat that just started and has no saved session yet.
fun buildsState(live: List<LiveChat>, ids: List<String>?, own: List<String> = emptyList()): ChatState? {
    if (ids.isNullOrEmpty() && live.none { it.spawnedBy != null }) return null
    val all = ids.orEmpty() + own
    val mine = live.filter {
        (ids != null && (it.sessionId in ids || it.firstSession in ids)) || (it.spawnedBy != null && it.spawnedBy in all)
    }
    return if (mine.any {
            it.pending > 0
        }
    ) {
        ChatState.Needs
    } else if (mine.any { it.running && !it.stalled }) ChatState.Running else null
}

// Each chat row by its root id and every member id, so an open chat on a sub-chat finds its row.
fun rowsById(
    saved: List<SavedSession>
): Map<String, SavedSession> = saved.flatMap { s ->
    (s.members ?: listOf(s.sessionId)).map {
        it to s
    }
}.toMap()

// The row id (root session) of any member id; other ids stay as they are.
fun Map<String, SavedSession>.rowId(id: String?) = id?.let { this[it]?.sessionId ?: it }
fun Map<String, SavedSession>.rowId(c: LiveChat) = c.sessionId?.let {
    this[it]?.sessionId
} ?: c.firstSession?.let { this[it]?.sessionId } ?: c.sessionId

data class StartedFrom(val text: String, val sessionId: String)

// web startedFrom on the grouped rows: a build folded into a row links to that row; a build listed on its own links to its
// spawnedBy row, or "another chat" when the parent is not listed.
fun startedFrom(saved: List<SavedSession>, sessionId: String?): StartedFrom? {
    if (sessionId == null) return null
    saved.firstOrNull {
        sessionId in it.buildMembers.orEmpty()
    }?.let { return StartedFrom("Started from ${it.title.ifBlank { "another chat" }}", it.sessionId) }
    val rows = rowsById(saved)
    val parent = rows[sessionId]?.spawnedBy ?: return null
    val row = rows[parent]
    return StartedFrom("Started from ${row?.title?.ifBlank { null } ?: "another chat"}", row?.sessionId ?: parent)
}

@Serializable
data class Repo(
    val name: String,
    val cwd: String,
    val root: String = "",
    val kind: String = "other",
    val branch: String = "",
    val dirty: Int = 0,
    val lastCommit: Double = 0.0
)

@Serializable
data class Worktree(val id: String = "", val repo: String = "", val cwd: String, val name: String = "")

data class Workspace(val repos: List<Repo> = emptyList(), val trees: List<Worktree> = emptyList(), val saved: List<SavedSession> = emptyList(), val pins: List<String> = emptyList(), val seen: Map<String, Long> = emptyMap())

// An archived chat in the bin (shared/protocol.ts BinnedSession); the server deletes it BIN_MS after deletedAt.
@Serializable
data class BinnedSession(
    val sessionId: String,
    val title: String = "",
    val cwd: String = "",
    val lastModified: Long = 0,
    val deletedAt: Long = 0
)

const val BIN_MS = 7 * 24 * 60 * 60 * 1000L

// web binLeft in folders.ts: days from 24 hours, else hours, at least one.
fun binLeft(deletedAt: Long, now: Long = System.currentTimeMillis()): String {
    val h = maxOf(1L, Math.round((deletedAt + BIN_MS - now) / 3_600_000.0))
    return if (h >= 24) "${Math.round(h / 24.0)}d left" else "${h}h left"
}

fun withRestored(ws: Workspace, saved: SavedSession, pinned: Boolean) = ws.copy(
    saved = listOf(saved) + ws.saved.filter { it.sessionId != saved.sessionId },
    pins = if (pinned) (ws.pins - saved.sessionId) + saved.sessionId else ws.pins,
)

fun inside(cwd: String, dir: String) = cwd == dir || cwd.startsWith("$dir/")

// The repo folder a working directory belongs to: the owner of the worktree it is in, else the deepest repo containing it.
fun folderKey(cwd: String, repos: List<Repo>, trees: List<Worktree>): String {
    val tree = trees.firstOrNull { inside(cwd, it.cwd) }
    if (tree != null) return tree.repo.ifEmpty { tree.cwd }
    var best: String? = null
    for (r in repos) if (inside(cwd, r.cwd) && r.cwd.length > (best?.length ?: -1)) best = r.cwd
    return best ?: cwd
}

// The folder whose chats are personal, from /api/settings; empty means every folder is work.
var personalRoot = ""

// shared/workspace/workspace.ts ASK_DIRS: the personal Ask Claude folder counts as personal.
fun segmentOf(
    key: String,
    root: String = personalRoot
) = if (key.endsWith("/.agentview/codex-personal") || (root.isNotEmpty() && inside(key, root))) PERSONAL else WORK

fun folderName(key: String) = key.substringAfterLast('/').ifEmpty { key }

// How a chat's place is labelled: its repo, plus the worktree name when the folder is inside a worktree.
fun chatPlace(ws: Workspace, cwd: String): String {
    val repo = folderName(folderKey(cwd, ws.repos, ws.trees))
    val tree = ws.trees.firstOrNull { inside(cwd, it.cwd) } ?: return repo
    return "$repo · ${tree.name.substringAfterLast('/')}"
}

fun isDefaultBranch(b: String?) = b.isNullOrEmpty() || b == "main" || b == "master" || b == "HEAD"

// web chatBranch: the chat's own branch, or its folder's when the saved one is a helper subagent's worktree; none on a default branch or HEAD.
fun chatBranch(saved: String?, repo: String?): String? {
    val b = if (saved != null && !saved.startsWith("worktree-agent-")) saved else repo
    return b.takeIf { !isDefaultBranch(it) }
}

enum class ChatState { Needs, Failed, Running, Done }

// builds is buildsState of the row's open build chats: their Needs you and Running lift the row.
fun chatState(live: LiveChat?, saved: SavedSession?, seen: Map<String, Long>, builds: ChatState? = null): ChatState? {
    if ((live?.pending ?: 0) > 0 || builds == ChatState.Needs) return ChatState.Needs
    if (live?.failed == true) return ChatState.Failed
    if (live?.running == true && !live.stalled) return ChatState.Running
    if (builds == ChatState.Running) return ChatState.Running
    if (live?.running == true) return null
    // A chat with sub-chats or builds reads the latest mark of its root and members; Mark as unread zeroes the root's.
    val id = if (saved?.members != null) saved.sessionId else live?.sessionId ?: saved?.sessionId ?: return null
    val at = maxOf(live?.lastActive ?: 0, saved?.lastModified ?: 0)
    val marks = (listOf(id, live?.sessionId) + saved?.members.orEmpty() + saved?.buildMembers.orEmpty()).mapNotNull {
        it?.let(seen::get)
    }
    val s = if (seen[id] == 0L) 0L else marks.maxOrNull() ?: return null
    return if (at > s) ChatState.Done else null
}

// The line under a repo in a picker: its root folder and branch (web RepoPicker).
fun repoDetail(r: Repo) = metaLine(r.root, if (r.kind == "new") "empty" else r.branch.ifEmpty { "no git" })

private fun urgency(c: LiveChat) = if (c.pending > 0) 0 else if (c.running) 1 else 2
val byUrgency = Comparator<LiveChat> { a, b -> urgency(a) - urgency(b) }.thenByDescending { it.lastActive }

// shared/util.ts heldOrder: the keys in their held order; keys not held come first in the order given, held keys no longer present are dropped.
fun heldOrder(held: List<String>?, keys: List<String>): List<String> {
    val slot = held.orEmpty().withIndex().associate { it.value to it.index }
    return keys.filter { it !in slot } + keys.filter { it in slot }.sortedBy { slot.getValue(it) }
}

private fun <T> List<T>.heldBy(held: List<String>?, id: (T) -> String): List<T> {
    val byId = associateBy(id)
    return heldOrder(held, byId.keys.toList()).map { byId.getValue(it) }
}

private fun <T> MutableList<T>.holdBy(held: List<String>?, id: (T) -> String) {
    val ordered = heldBy(held, id)
    clear()
    addAll(ordered)
}

private val LiveChat.heldKey get() = sessionId ?: id

// The order taken when the Sessions screen opens or its search, segment or status changes: the groups, the rows inside each group (open chats by urgency, then saved) and the Recent list, newest first.
class HeldOrder(val groups: List<String>, val rows: List<String>, val recent: List<String>)

fun holdOrder(groups: List<RepoGroup>) = HeldOrder(
    groups.map { it.key },
    groups.flatMap { g -> g.open.map { it.heldKey } + g.recent.map { it.sessionId } },
    groups.flatMap { g ->
        g.open.map {
            it.heldKey to it.lastActive
        } + g.recent.map { it.sessionId to it.lastModified }
    }.sortedByDescending { it.second }.map { it.first },
)

private fun List<String>.withNew(keys: List<String>): List<String> {
    val known = toSet()
    val added = keys.filter { it !in known }
    return if (added.isEmpty()) this else added + this
}

// Groups and chats that appeared since go first, once, and stay held; this when nothing is new.
fun HeldOrder.extend(groups: List<RepoGroup>): HeldOrder {
    val now = holdOrder(groups)
    val next = HeldOrder(this.groups.withNew(now.groups), rows.withNew(now.rows), recent.withNew(now.recent))
    return if (next.groups === this.groups && next.rows === rows && next.recent === recent) this else next
}

class RepoGroup(val key: String, val name: String) {
    val open = mutableListOf<LiveChat>()
    val recent = mutableListOf<SavedSession>()
    var last = 0L
    var waiting = 0
}

fun queryWords(q: String) = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }

fun matchesWords(words: List<String>, vararg texts: String?): Boolean {
    if (words.isEmpty()) return false
    val hay = texts.joinToString(" ") { it ?: "" }.lowercase()
    return words.all { hay.contains(it) }
}

// The repos the New chat sheet offers, the open chat's repo first, and that repo's key.
fun newChatChoices(groups: List<RepoGroup>, ws: Workspace, sessionCwd: String?): Pair<String?, List<RepoChoice>> {
    val here = sessionCwd?.ifEmpty {
        null
    }?.let { c -> folderKey(c, ws.repos, ws.trees) }?.takeIf { k -> groups.any { g -> g.key == k } }
    return here to groups.sortedByDescending { g -> g.key == here }.map { g ->
        RepoChoice(
            g.key, g.name,
            ws.repos.firstOrNull {
                it.cwd == g.key
            }?.let(::repoDetail)
        )
    }
}

// The first max choices, plus the picked one when it is further down; all of them once expanded.
fun shownChoices(choices: List<RepoChoice>, picked: String?, all: Boolean, max: Int = 5): List<RepoChoice> =
    if (all || choices.size <= max) choices else choices.filterIndexed { i, c -> i < max || c.key == picked }

// web shared/chat/chatSearch.ts: a chat matches when every word of the query is, ignoring case, in its title, repo name, or the title, first prompt, summary or branch of its saved copy.
fun chatMatches(words: List<String>, title: String, saved: SavedSession?, repo: String?) =
    matchesWords(words, title, saved?.title, saved?.firstPrompt, saved?.summary, saved?.gitBranch, repo)

// web Bin.tsx: while the Sessions search has text, the bin chats whose title or repo match; all of them otherwise.
fun binMatches(filter: String, bin: List<BinnedSession>, repo: (BinnedSession) -> String?): List<BinnedSession> {
    val words = queryWords(filter)
    return if (words.isEmpty()) bin else bin.filter { chatMatches(words, it.title, null, repo(it)) }
}

// shared/workspace/nest.ts: true when nesting child under parent would loop.
fun nestLoops(nests: Map<String, String>, child: String, parent: String): Boolean {
    var at: String? = parent
    var n = 0
    while (at != null && n++ < 100) {
        if (at == child) return true
        at = nests[at]
    }
    return false
}

// shared/workspace/nest.ts nestTargets: the chats id can nest under, matching query in the title or folder.
fun nestTargets(chats: List<SavedSession>, id: String, query: String = ""): List<SavedSession> {
    val nests = chats.mapNotNull { c -> c.nestedIn?.let { c.sessionId to it } }.toMap()
    val q = query.trim().lowercase()
    val current = chats.firstOrNull { it.sessionId == id }?.nestedIn
    return chats.filter { c -> !nestLoops(nests, id, c.sessionId) && c.sessionId != current && (q.isEmpty() || q in c.title.lowercase() || q in c.cwd.lowercase()) }
}

// shared/workspace/nest.ts nestedRows: the chats nested under each listed chat, newest first.
fun nestedRows(chats: List<SavedSession>): Map<String, List<SavedSession>> {
    val ids = chats.mapTo(mutableSetOf()) { it.sessionId }
    return chats.filter {
        it.nestedIn != null && it.nestedIn in ids
    }.groupBy { it.nestedIn!! }.mapValues { (_, l) -> l.sortedByDescending { it.lastModified } }
}

// ws.saved holds the grouped rows (groupChats), so an open chat on a sub-chat stands for its root's row.
fun groupByRepo(live: List<LiveChat>, ws: Workspace, filter: String = "", held: HeldOrder? = null): List<RepoGroup> {
    val words = queryWords(filter)
    val saved = rowsById(ws.saved)
    val m = LinkedHashMap<String, RepoGroup>()
    fun add(cwd: String, title: String, sessionId: String?, last: Long): RepoGroup? {
        val key = folderKey(cwd, ws.repos, ws.trees)
        val name = folderName(key)
        if (words.isNotEmpty()) {
            val s = sessionId?.let { saved[it] }
            if (!chatMatches(words, title, s, name)) return null
        }
        val g = m.getOrPut(key) { RepoGroup(key, name) }
        g.last = maxOf(g.last, last)
        return g
    }
    val buildOf = buildOfLive(ws.saved)
    val (folded, open) = live.partition { buildOf(it) != null }
    val shown = mutableSetOf<String>()
    for (c in open.sortedWith(byUrgency)) {
        val id = saved.rowId(c)
        if (id != null && !shown.add(id)) continue
        val g = add(c.cwd, c.title, c.sessionId, c.lastActive) ?: continue
        g.open += c
        if (c.pending > 0) g.waiting++
    }
    val ids = open.mapNotNull { saved.rowId(it) }.toSet() + nestedRows(ws.saved).values.flatten().map { it.sessionId }
    for (s in ws.saved) if (s.sessionId !in ids) add(s.cwd, s.title, s.sessionId, s.lastModified)?.recent?.add(s)
    for (c in folded) {
        val id = buildOf(c)!!
        val g = m.values.firstOrNull { g ->
            g.recent.any {
                it.sessionId == id
            } || g.open.any { saved.rowId(it.sessionId) == id }
        }
        if (g != null && c.pending > 0) g.waiting++
    }
    for (r in ws.repos) if (r.cwd !in m && (words.isEmpty() || matchesWords(words, r.name))) {
        m[r.cwd] = RepoGroup(r.cwd, folderName(r.cwd)).apply {
            last = r.lastCommit.toLong()
        }
    }
    for (g in m.values) {
        g.open.sortWith(byUrgency)
        g.recent.sortByDescending { it.lastModified }
        g.open.holdBy(held?.rows) { it.heldKey }
        g.recent.holdBy(held?.rows) { it.sessionId }
    }
    val (waiting, rest) = m.values.sortedByDescending { it.last }.partition { it.waiting > 0 }
    return waiting + rest.heldBy(held?.groups) { it.key }
}

const val RECENT = 6

data class ChatItem(val live: LiveChat?, val saved: SavedSession?, val repo: String? = null) {
    val key get() = live?.id ?: saved!!.sessionId
    val heldKey get() = live?.heldKey ?: saved!!.sessionId
}

fun recentRows(groups: List<RepoGroup>, filter: String, pins: Set<String> = emptySet(), status: StatusFilter = StatusFilter.All, saved: Map<String, SavedSession> = emptyMap(), seen: Map<String, Long> = emptyMap(), held: HeldOrder? = null, live: List<LiveChat> = emptyList()): List<ChatItem> {
    val every = status != StatusFilter.All
    return groups.flatMap { g ->
        g.open.filter {
            every || (it.pending == 0 && saved.rowId(it.sessionId) !in pins)
        }.map {
            ChatItem(it, null, g.name) to it.lastActive
        } + g.recent.filter { every || it.sessionId !in pins }.map { ChatItem(null, it, g.name) to it.lastModified }
    }
        .sortedByDescending { it.second }.map { it.first }
        .heldBy(held?.recent) { it.heldKey }
        .filter { status.matches(it.state(saved, seen, live)) }
        .let { if (filter.isBlank() && !every) it.take(RECENT) else it }
}

enum class StatusFilter(val label: String) {
    All("All"), Running("Running"), Needs("Needs you"), Done("Done");

    fun matches(s: ChatState?) = when (this) {
        All -> true
        Running -> s == ChatState.Running
        Needs -> s == ChatState.Needs || s == ChatState.Failed
        Done -> s == ChatState.Done
    }
}

fun ChatItem.state(saved: Map<String, SavedSession>, seen: Map<String, Long>, live: List<LiveChat> = emptyList()): ChatState? {
    val s = this.live?.sessionId?.let { saved[it] } ?: this.saved
    return chatState(this.live, s, seen, buildsState(live, s?.buildMembers, s?.ownIds().orEmpty()))
}

fun ChatItem.stalled() = live?.stalled == true

fun RepoGroup.items() = open.map { ChatItem(it, null, name) } + recent.map { ChatItem(null, it, name) }

fun statusCount(groups: List<RepoGroup>, status: StatusFilter, saved: Map<String, SavedSession>, seen: Map<String, Long>, live: List<LiveChat> = emptyList()) =
    groups.sumOf { g -> g.items().count { status.matches(it.state(saved, seen, live)) } }

// Mute is kept by row id; a muted row silences every member session.
fun mutedIds(muted: Set<String>, saved: List<SavedSession>) = muted + saved.filter {
    it.sessionId in muted
}.flatMap { it.members.orEmpty() }

// The pinned row ids: a pin kept under a sub-chat id counts for its root.
fun rowPins(ws: Workspace, saved: Map<String, SavedSession> = rowsById(ws.saved)) = ws.pins.map {
    saved.rowId(it)!!
}.distinct()

// Pinned chats, live or saved, that match the filter.
fun pinnedRows(live: List<LiveChat>, ws: Workspace, filter: String): List<ChatItem> {
    val words = queryWords(filter)
    val saved = rowsById(ws.saved)
    return rowPins(ws, saved).mapNotNull { id ->
        val c = live.sortedWith(byUrgency).firstOrNull { saved.rowId(it.sessionId) == id }
        val s = if (c == null) saved[id] else null
        val title = c?.title ?: s?.title ?: return@mapNotNull null
        val cwd = c?.cwd ?: s!!.cwd
        val repo = folderName(folderKey(cwd, ws.repos, ws.trees))
        if (words.isNotEmpty() && !chatMatches(words, title, saved[id], repo)) null else ChatItem(c, s, repo)
    }
}

// shared/chat/sections.ts sectionName: a typed section name, trimmed and single-spaced.
fun sectionName(name: String) = name.trim().replace(Regex("\\s+"), " ").take(60)

// shared/chat/sections.ts sectionList: the sections in use with their chat counts, by name.
fun sectionList(chats: List<SavedSession>) = chats.mapNotNull {
    it.section
}.groupingBy { it }.eachCount().toSortedMap().map { (name, n) -> name to n }

// shared/chat/sections.ts sectionChoices: the other sections, and a new name when the typed one is unused.
fun sectionChoices(chats: List<SavedSession>, current: String?, typed: String): Pair<List<Pair<String, Int>>, String?> {
    val all = sectionList(chats)
    val name = sectionName(typed)
    return all.filter {
        it.first != current
    } to name.takeIf { n -> n.isNotEmpty() && all.none { it.first.equals(n, ignoreCase = true) } }
}

// Move to section: the sectioned chats that match the filter, newest first, sections by name; pinned and nested chats stay out.
fun sectionRows(live: List<LiveChat>, ws: Workspace, filter: String): List<Pair<String, List<ChatItem>>> {
    val words = queryWords(filter)
    val saved = rowsById(ws.saved)
    val pins = rowPins(ws, saved).toSet()
    val nested = nestedRows(ws.saved).values.flatten().map { it.sessionId }.toSet()
    return ws.saved.filter {
        it.section != null && it.sessionId !in pins && it.sessionId !in nested
    }.sortedByDescending { it.lastModified }.groupBy { it.section!! }.toSortedMap().map { (name, chats) ->
        name to chats.mapNotNull { s ->
            val c = live.sortedWith(byUrgency).firstOrNull { saved.rowId(it.sessionId) == s.sessionId }
            val repo = folderName(folderKey(s.cwd, ws.repos, ws.trees))
            if (words.isNotEmpty() && !chatMatches(words, s.title, s, repo)) null else ChatItem(c, if (c == null) s else null, repo)
        }
    }.filter { it.second.isNotEmpty() }
}

// Chats waiting on the user that match the filter, most urgent first.
fun waitingRows(live: List<LiveChat>, ws: Workspace, filter: String): List<LiveChat> {
    val words = queryWords(filter)
    val saved = rowsById(ws.saved)
    return live.filter { c ->
        val s = saved[c.sessionId]
        c.pending > 0 && (words.isEmpty() || chatMatches(words, c.title, s, folderName(folderKey(c.cwd, ws.repos, ws.trees))))
    }.sortedWith(byUrgency)
}

data class Glance(val running: Int, val needs: Int, val unread: Int)

data class FolderBadge(val count: Int, val label: String)

// web folderBadge: a folder's one badge counts the chats to look at (need you or unread); running chats show on their rows.
fun folderBadge(g: Glance): FolderBadge? {
    val count = g.needs + g.unread
    if (count == 0) return null
    val label = listOfNotNull(
        g.needs.takeIf {
            it > 0
        }?.let {
            "$it ${if (it == 1) "needs" else "need"} you"
        },
        g.unread.takeIf { it > 0 }?.let { "$it unread" }
    ).joinToString(", ")
    return FolderBadge(count, label)
}

fun groupGlance(g: RepoGroup, seen: Map<String, Long>, live: List<LiveChat> = emptyList()): Glance {
    var running = 0
    var needs = 0
    var unread = 0
    fun count(s: ChatState?) {
        when (s) {
            ChatState.Running -> running++
            ChatState.Needs -> needs++
            ChatState.Done -> unread++
            else -> {}
        }
    }
    g.open.forEach { count(chatState(it, null, seen)) }
    g.recent.forEach { count(chatState(null, it, seen, buildsState(live, it.buildMembers, it.ownIds()))) }
    return Glance(running, needs, unread)
}

// The row ids of the listed chats that are Done.
fun doneChats(
    live: List<LiveChat>,
    saved: List<SavedSession>,
    seen: Map<String, Long>,
    savedById: Map<String, SavedSession>
) =
    live.mapNotNull { c ->
        val s = c.sessionId?.let(savedById::get)
        if (chatState(c, s, seen) == ChatState.Done) s?.sessionId ?: c.sessionId else null
    } +
        saved.filter { chatState(null, it, seen) == ChatState.Done }.map { it.sessionId }

fun since(t: Long, now: Long = System.currentTimeMillis()): String {
    val m = maxOf(0L, (now - t) / 60_000)
    if (m < 1) return "just now"
    if (m < 60) return "${m}m ago"
    if (m < 1440) return "${m / 60}h ago"
    fun day(x: Long) = Calendar.getInstance().apply {
        timeInMillis = x
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    val d = Math.round((day(now) - day(t)) / 864e5)
    return if (d == 1L) "yesterday" else if (d < 7) "${d}d ago" else "${d / 7}w ago"
}

fun metaLine(vararg parts: String?) = parts.filter { !it.isNullOrEmpty() }.joinToString(" · ")

fun renameTitle(text: String, current: String): String? {
    val t = text.trim()
    return if (t.isNotEmpty() && t != current) t else null
}
