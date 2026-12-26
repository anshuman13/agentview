package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.codex.autopilot.GitCommit
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.lineDiff

// shared/protocol.ts GitStatus.
@Serializable
data class GitFile(
    val path: String,
    val status: String = "M",
    val staged: Boolean = false,
    val conflict: Boolean = false
)

// Files outside the chat's folder, named from it (`../a.ts`).
@Serializable
data class GitOutside(val staged: List<String> = emptyList())

@Serializable
data class GitStatus(
    val branch: String = "",
    val ahead: Int = 0,
    val behind: Int = 0,
    val files: List<GitFile> = emptyList(),
    val hashes: Map<String, String> = emptyMap(),
    val outside: GitOutside = GitOutside(),
    // What git has stopped in, such as a merge. The graph has it, not the status.
    val operation: String? = null
)

@Serializable
data class GitOperation(val operation: String? = null)

fun parseGitStatus(body: String): GitStatus = protocolJson.decodeFromString(GitStatus.serializer(), body)

// Says which files outside the chat's folder a commit takes too. A stopped merge has its own.
// shared: also-commits.json, the desktop's `also_commits`.
fun alsoCommits(staged: List<String>, stopped: Boolean): String? = when {
    stopped || staged.isEmpty() -> null
    staged.size == 1 -> "Also commits ${staged[0]}, staged outside this folder"
    else -> "Also commits ${staged.size} files staged outside this folder"
}

fun parseGitOperation(body: String) = protocolJson.decodeFromString(GitOperation.serializer(), body).operation

// What happened to a file, unless it only changed.
fun stateWord(f: GitFile) = when (f.status) {
    "?", "A" -> "New"
    "D" -> "Deleted"
    "R" -> "Renamed"
    else -> null
}

fun pathsBody(files: List<GitFile>) = buildJsonObject {
    put("paths", JsonArray(files.map { JsonPrimitive(it.path) }))
}.toString()
fun commitBody(message: String, force: Boolean = false) = buildJsonObject {
    put("message", message)
    if (force) put("force", true)
}.toString()

// Where the server found a mark of a conflict in what is staged, with its sentence.
data class ConflictMarks(val file: String, val line: Int, val text: String) {
    // The app opens no file outside the chat's folder.
    val opens get() = !file.startsWith("../")
}

private val MARKS = Regex("^(.+) still has the marks of a conflict on line (\\d+)(,.*)?$")

// shared: conflict-marks.json, the desktop's `marks_in`.
fun marksIn(error: String) = MARKS.find(error)?.let {
    ConflictMarks(it.groupValues[1], it.groupValues[2].toInt(), error)
}

// A copy the server kept before an undo, and the files in it.
@Serializable
data class Undone(val id: String, val files: List<String>)

// `undone` is missing when no file changed. `changed` names files with other text by now; then nothing was written.
@Serializable
data class UndoReply(val undone: Undone? = null, val changed: List<String> = emptyList())

private const val NAMED = 3

private fun nameOf(path: String) = path.substringAfterLast('/')

// What a page says after an undo, or after it was brought back, and the button that takes that back.
// shared: undo-text.json, the desktop's `undone_text`.
fun undoneLine(files: List<String>, back: Boolean): Pair<String, String> {
    val one = files.singleOrNull()
    val what = if (one != null) "${nameOf(one)} is" else "${files.size} files are"
    return when {
        back -> "$what back" to "Undo"
        one != null -> "$what as it was" to "Bring it back"
        else -> "$what undone" to "Bring them back"
    }
}

// shared: undo-text.json, the desktop's `undo_all_ask`.
fun undoAllAsk(files: Int, new: Boolean): Pair<String, String> {
    val removes = if (new) ", and new files are removed" else ""
    return "Undo the changes in $files ${if (files == 1) "file" else "files"}?" to
        "They go back to what is staged or committed$removes. A copy is kept for 7 days."
}

// shared: undo-text.json, the desktop's `changed_ask`.
fun changedAsk(files: List<String>): Pair<String, String> {
    val one = files.singleOrNull()
    val title = if (one != null) "${nameOf(one)} has changed since" else "${files.size} files have changed since"
    val more = if (files.size > NAMED) " and ${files.size - NAMED} more" else ""
    val whose = if (one != null) "it has" else "they have"
    return title to "This replaces the text in ${files.take(NAMED).joinToString()}$more. " +
        "A copy of the text $whose now is kept for 7 days."
}

fun fileDiff(original: String, content: String): List<DiffLine> {
    val a = original.split('\n')
    val b = content.split('\n')
    var head = 0
    while (head < a.size && head < b.size && a[head] == b[head]) head++
    var tail = 0
    while (tail < a.size - head && tail < b.size - head && a[a.size - 1 - tail] == b[b.size - 1 - tail]) tail++
    val mid = lineDiff(
        a.subList(head, a.size - tail).joinToString("\n"),
        b.subList(head, b.size - tail).joinToString("\n")
    )
        .let { if (head < a.size - tail || head < b.size - tail) it else emptyList() }
    return a.subList(0, head).map { DiffLine(' ', it) } + mid +
        a.subList(a.size - tail, a.size).map { DiffLine(' ', it) }
}

fun changesOnly(lines: List<DiffLine>, context: Int = 3): List<DiffLine> {
    val near = BooleanArray(lines.size)
    lines.forEachIndexed { i, l ->
        if (l.mark != ' ') for (k in maxOf(0, i - context)..minOf(lines.size - 1, i + context)) near[k] = true
    }
    val out = mutableListOf<DiffLine>()
    var hidden = 0
    lines.forEachIndexed { i, l ->
        if (near[i]) {
            if (hidden > 0) out += DiffLine('@', "$hidden unchanged lines")
            hidden = 0
            out += l
        } else {
            hidden++
        }
    }
    if (hidden > 0) out += DiffLine('@', "$hidden unchanged lines")
    return out
}

@Serializable data class PrFile(val path: String, val additions: Int = 0, val deletions: Int = 0)

fun splitDiff(diff: String): Map<String, String> = diffParts(diff).mapValues { (_, part) ->
    val at = part.indexOf("\n@@")
    if (at >= 0) part.substring(at + 1) else ""
}

// Each file's part of the diff with its header, which also tells two versions of a picture apart.
fun diffParts(diff: String): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    val head = Regex("^diff --git a/.* b/(.*)$", RegexOption.MULTILINE)
    for (part in diff.split(Regex("(?m)^(?=diff --git )"))) {
        val m = head.find(part) ?: continue
        out[m.groupValues[1]] = part
    }
    return out
}

fun patchLines(patch: String): List<DiffLine> = patch.trimEnd('\n').split('\n').map { l ->
    val mark = diffMark(l)
    DiffLine(mark, if (mark == '@' || l.isEmpty()) l else l.substring(1))
}

fun diffMark(line: String) = when {
    line.startsWith("@@") -> '@'
    line.startsWith("+") -> '+'
    line.startsWith("-") -> '-'
    else -> ' '
}

// A diff line with its line number: in the new file for kept and added lines, in the old file for removed ones, 0 for a
// fold.
data class DiffRow(val line: DiffLine, val no: Int)

fun diffRows(lines: List<DiffLine>, onlyChanges: Boolean, context: Int = 3): List<DiffRow> {
    var old = 0
    var new = 0
    val numbered = lines.map { l ->
        DiffRow(
            l,
            when (l.mark) { '-' -> ++old
                '+' -> ++new
                else -> {
                    old++
                    ++new
                } }
        )
    }
    if (!onlyChanges) return numbered
    val folded = changesOnly(lines, context)
    var i = 0
    return folded.map { f ->
        if (f.mark == '@') {
            DiffRow(f, 0)
        } else {
            while (numbered[i].line !== f) i++
            numbered[i++]
        }
    }
}

fun fileDiffLines(original: String, content: String): List<DiffLine> =
    if (original.isEmpty()) {
        content.removeSuffix("\n").split('\n').filter {
            content.isNotEmpty()
        }.map { DiffLine('+', it) }
    } else {
        fileDiff(original, content)
    }

fun blockOf(lines: List<DiffLine>, line: DiffLine): Int {
    var block = -1
    var inBlock = false
    for (l in lines) {
        if (l.mark == ' ') {
            inBlock = false
        } else if (!inBlock) {
            block++
            inBlock = true
        }
        if (l === line) return if (l.mark == ' ') -1 else block
    }
    return -1
}

fun revertBlock(lines: List<DiffLine>, k: Int): String {
    val out = ArrayList<String>()
    var block = -1
    var inBlock = false
    for (l in lines) {
        if (l.mark == ' ') {
            inBlock = false
            out += l.text
            continue
        }
        if (!inBlock) {
            block++
            inBlock = true
        }
        if (l.mark == (if (block == k) '-' else '+')) out += l.text
    }
    return out.joinToString("\n")
}

fun commentPrompt(path: String, row: DiffRow, comment: String): String {
    val where = if (row.line.mark == '-') "$path:${row.no} (removed line)" else "$path:${row.no}"
    return "$where\n> ${row.line.text}\n\n${comment.trim()}"
}

fun appendPrompt(draft: String, prompt: String) = if (draft.isBlank()) prompt else draft.trimEnd() + "\n\n" + prompt

// shared: server/src/workspace/git.ts branchDiff, the commits this branch made since the default branch.
@Serializable data class BranchDiff(
    val base: String = "",
    val scope: String = "",
    val files: List<PrFile> = emptyList(),
    val diff: String = "",
    val commits: List<GitCommit> = emptyList()
)

fun parseBranchDiff(body: String): BranchDiff = protocolJson.decodeFromString(BranchDiff.serializer(), body)

// shared: server/src/workspace/git.ts branchList, the local and remote branches the Changes screen can compare against.
@Serializable data class BranchList(val branches: List<String> = emptyList(), val base: String = "")

fun parseBranchList(body: String): BranchList = protocolJson.decodeFromString(BranchList.serializer(), body)

// The picked compare-against branch, kept per folder.
fun compareBaseKey(cwd: String) = "compareBase:$cwd"

// Mark as viewed keeps a row key (s:path or w:path) to the blob it was viewed at.
fun rowKey(f: GitFile) = (if (f.staged) "s:" else "w:") + f.path

fun viewedAfter(saved: Map<String, String>, hashes: Map<String, String>, toggle: String? = null): Map<String, String> {
    val out = saved.filter { (k, h) -> hashes[k] == h && k != toggle }.toMutableMap()
    val h = toggle?.let { hashes[it] }
    if (toggle != null && h != null && saved[toggle] != h) out[toggle] = h
    return out
}

fun viewedKey(cwd: String) = "viewedFiles:$cwd"
private val viewedSerializer = kotlinx.serialization.builtins.MapSerializer(String.serializer(), String.serializer())
fun decodeViewed(s: String?): Map<String, String> = s?.let {
    runCatching { protocolJson.decodeFromString(viewedSerializer, it) }.getOrNull()
} ?: emptyMap()
fun encodeViewed(m: Map<String, String>): String = protocolJson.encodeToString(viewedSerializer, m)

fun parseCommitDiff(body: String): BranchDiff = parseBranchDiff(body)

// On the default branch itself the commits are what origin does not
// have yet.
// The Changes ⋯ menu: unfolded diffs, and ws=0 to hide whitespace-only
// changes.
fun toggledOpen(open: List<String>, path: String) = if (path in open) open - path else open + path
fun diffPath(route: String, params: Map<String, String?>, hideWs: Boolean): String {
    val q = (params + ("ws" to if (hideWs) "0" else null)).filterValues {
        !it.isNullOrEmpty()
    }.map { (k, v) -> "$k=${java.net.URLEncoder.encode(v, "UTF-8").replace("+", "%20")}" }
    return "/api/git/$route" + if (q.isEmpty()) "" else "?" + q.joinToString("&")
}
const val HIDE_WS_KEY = "hideWhitespace"

// All changes is the branch against its base, "uncommitted" the working tree against HEAD.
const val SCOPE_KEY = "diffScope"
const val UNCOMMITTED = "uncommitted"

fun committedLabel(branch: String?, base: String, scope: String = "") = when {
    scope == UNCOMMITTED -> "Uncommitted changes"
    branch == base -> "Not pushed"
    else -> "Committed since $base"
}
