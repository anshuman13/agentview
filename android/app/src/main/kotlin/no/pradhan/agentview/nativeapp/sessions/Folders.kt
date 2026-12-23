package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.chat.RepoChoice
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.Worktree
import java.util.Calendar

// The grouping, state and search logic of the sessions list.

// web groupChats: one row per chat, the root session with the group's last activity, the count label and every member
// id when it has sub-chats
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
            },
            folded = r.buildRows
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

fun Map<String, String>.buildOf(c: LiveChat) = c.sessionId?.let { this[it] } ?: c.firstSession?.let { this[it] }

fun SavedSession.ownIds() = members ?: listOf(sessionId)

// web buildOfLive: the row an open build chat folds into, by its saved session, else by the chat that started it while
// it has none.
fun buildOfLive(saved: List<SavedSession>): (LiveChat) -> String? {
    val builds = buildRows(saved)
    val rows = saved.flatMap { s -> s.ownIds().map { it to s.sessionId } }.toMap()
    return { c -> builds.buildOf(c) ?: c.spawnedBy?.let { rows[it] ?: builds[it] } }
}

// web unlistedBuild: an open build chat whose session is not in the saved list yet, so its row cannot fold under the
// chat that started it.
fun unlistedBuild(live: List<LiveChat>, saved: List<SavedSession>) = live.any { c ->
    c.spawnedBy != null && c.sessionId != null && saved.none {
        it.sessionId == c.sessionId || c.sessionId in it.members.orEmpty() || c.sessionId in it.buildMembers.orEmpty()
    }
}

// Each chat row by its root id and every member id, so an open chat on a sub-chat finds its row.
fun rowsById(
    saved: List<SavedSession>
): Map<String, SavedSession> = saved.flatMap { s ->
    (s.members ?: listOf(s.sessionId)).map {
        it to s
    }
}.toMap()

fun Map<String, SavedSession>.rowId(id: String?) = id?.let { this[it]?.sessionId ?: it }
fun Map<String, SavedSession>.rowId(c: LiveChat) = c.sessionId?.let {
    this[it]?.sessionId
} ?: c.firstSession?.let { this[it]?.sessionId } ?: c.sessionId

data class StartedFrom(val text: String, val sessionId: String)

// web startedFrom on the grouped rows: a build folded into a row links to that row; a build listed on its own links to
// its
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

data class Workspace(
    val repos: List<Repo> = emptyList(),
    val trees: List<Worktree> = emptyList(),
    val saved: List<SavedSession> = emptyList(),
    val pins: List<String> = emptyList()
)

const val BIN_MS = 7 * 24 * 60 * 60 * 1000L

// Days from 24 hours, else hours, at least one.
fun binLeft(deletedAt: Long, now: Long = System.currentTimeMillis()): String {
    val h = maxOf(1L, Math.round((deletedAt + BIN_MS - now) / HOUR_MILLIS))
    return if (h >= HOURS_PER_DAY) "${Math.round(h / HOURS_PER_DAY.toDouble())}d left" else "${h}h left"
}

fun withRestored(ws: Workspace, saved: SavedSession, pinned: Boolean) = ws.copy(
    saved = listOf(saved) + ws.saved.filter { it.sessionId != saved.sessionId },
    pins = if (pinned) (ws.pins - saved.sessionId) + saved.sessionId else ws.pins,
)

fun inside(cwd: String, dir: String) = cwd == dir || cwd.startsWith("$dir/")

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
private val ASK_PERSONAL = Regex("/\\.(mekk|agentview)/codex-personal$")

fun segmentOf(
    key: String,
    root: String = personalRoot
) = if (ASK_PERSONAL.containsMatchIn(key) || (root.isNotEmpty() && inside(key, root))) PERSONAL else WORK

fun folderName(key: String) = key.substringAfterLast('/').ifEmpty { key }

fun chatPlace(ws: Workspace, cwd: String): String {
    val repo = folderName(folderKey(cwd, ws.repos, ws.trees))
    val tree = ws.trees.firstOrNull { inside(cwd, it.cwd) } ?: return repo
    return "$repo · ${tree.name.substringAfterLast('/')}"
}

fun isDefaultBranch(b: String?) = b.isNullOrEmpty() || b == "main" || b == "master" || b == "HEAD"

// web chatBranch: the chat's own branch, or its folder's when the saved one is a helper subagent's worktree; none on a
// default branch or HEAD.
fun chatBranch(saved: String?, repo: String?): String? {
    val b = if (saved != null && !saved.startsWith("worktree-agent-")) saved else repo
    return b.takeIf { !isDefaultBranch(it) }
}

// The line under a repo in a picker: its root folder and branch (web RepoPicker).
fun repoDetail(r: Repo) = metaLine(r.root, if (r.kind == "new") "empty" else r.branch.ifEmpty { "no git" })

// The keys in their held order; keys not held come first in the order given, held keys no
// longer present are dropped.
fun heldOrder(held: List<String>?, keys: List<String>): List<String> {
    val slot = held.orEmpty().withIndex().associate { it.value to it.index }
    return keys.filter { it !in slot } + keys.filter { it in slot }.sortedBy { slot.getValue(it) }
}

// shared/util.ts withNew: the held order with keys that appeared since put first, once; the same list when nothing is
// new.
fun List<String>.withNew(keys: List<String>): List<String> {
    val known = toSet()
    val added = keys.filter { it !in known }
    return if (added.isEmpty()) this else added + this
}

class RepoGroup(val key: String, val name: String) {
    var last = 0L
        private set
    var waiting = false

    fun seen(at: Long) {
        last = maxOf(last, at)
    }
}

fun queryWords(q: String) = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }

fun matchesWords(words: List<String>, vararg texts: String?): Boolean {
    if (words.isEmpty()) return false
    val hay = texts.joinToString(" ") { it ?: "" }.lowercase()
    return words.all { hay.contains(it) }
}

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

// A chat matches when every word of the query is, ignoring case, in its title, repo
// name, or the title, first prompt, summary or branch of its saved copy.
fun chatMatches(words: List<String>, title: String, saved: SavedSession?, repo: String?) =
    matchesWords(words, title, saved?.title, saved?.firstPrompt, saved?.summary, saved?.gitBranch, repo)

// While the search has text, the bin chats whose title or repo match;
// all of them otherwise.
fun binMatches(filter: String, bin: List<BinnedSession>, repo: (BinnedSession) -> String?): List<BinnedSession> {
    val words = queryWords(filter)
    return if (words.isEmpty()) bin else bin.filter { chatMatches(words, it.title, null, repo(it)) }
}

// The row that folds the bin's search matches.
fun binToggle(open: Boolean, n: Int) = if (open) "Hide the bin" else "Show $n in the bin"

// Every project once, the ones with a waiting chat first and then the newest.
fun groupByRepo(live: List<LiveChat>, ws: Workspace): List<RepoGroup> {
    val m = LinkedHashMap<String, RepoGroup>()
    fun group(cwd: String) = folderKey(cwd, ws.repos, ws.trees).let { m.getOrPut(it) { RepoGroup(it, folderName(it)) } }
    for (s in ws.saved) group(s.cwd).seen(s.lastModified)
    for (c in live) {
        group(c.cwd).seen(c.lastActive)
        if (c.pending > 0) group(c.cwd).waiting = true
    }
    for (r in ws.repos) if (r.cwd !in m) group(r.cwd).seen(r.lastCommit.toLong())
    return m.values.sortedByDescending { it.last }.sortedByDescending { it.waiting }
}

fun mutedIds(muted: Set<String>, saved: List<SavedSession>) = muted + saved.filter {
    it.sessionId in muted
}.flatMap { it.members.orEmpty() }

fun rowPins(ws: Workspace, saved: Map<String, SavedSession> = rowsById(ws.saved)) = ws.pins.map {
    saved.rowId(it)!!
}.distinct()

fun since(t: Long, now: Long = System.currentTimeMillis()): String {
    val m = maxOf(0L, (now - t) / MINUTE_MS)
    if (m < 1) return "just now"
    if (m < MINUTES_PER_HOUR) return "${m}m ago"
    if (m < MINUTES_PER_DAY) return "${m / MINUTES_PER_HOUR}h ago"
    fun day(x: Long) = Calendar.getInstance().apply {
        timeInMillis = x
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    val d = Math.round((day(now) - day(t)) / DAY_MILLIS)
    return if (d == 1L) "yesterday" else if (d < DAYS_PER_WEEK) "${d}d ago" else "${d / DAYS_PER_WEEK}w ago"
}

fun metaLine(vararg parts: String?) = parts.filter { !it.isNullOrEmpty() }.joinToString(" · ")

fun renameTitle(text: String, current: String): String? {
    val t = text.trim()
    return if (t.isNotEmpty() && t != current) t else null
}

private const val HOUR_MILLIS = 3_600_000.0
private const val DAY_MILLIS = 864e5
private const val HOURS_PER_DAY = 24
private const val DAYS_PER_WEEK = 7
internal const val MINUTE_MS = 60_000L
internal const val MINUTES_PER_HOUR = 60
internal const val MINUTES_PER_DAY = 1440
