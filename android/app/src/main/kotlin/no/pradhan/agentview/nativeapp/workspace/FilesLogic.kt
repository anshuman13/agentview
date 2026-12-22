package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.chat.StoreState
import no.pradhan.agentview.nativeapp.chat.transcript.relPath
import no.pradhan.agentview.nativeapp.net.protocolJson

// The tree is the listed folders walked from the root, expanded folders inline.
@Serializable
data class DirEntry(val name: String, val dir: Boolean = false, val hidden: Boolean = false)

data class TreeRow(val name: String, val path: String, val dir: Boolean, val hidden: Boolean, val depth: Int)

@Serializable
data class FileData(
    val content: String = "",
    val original: String = "",
    val image: Boolean = false,
    val binary: Boolean = false,
    // 0 for a file that is not there; an older server leaves it out.
    val mtime: Double? = null,
    val error: String? = null
)

fun parseDir(body: String): List<DirEntry> = protocolJson.decodeFromString(ListSerializer(DirEntry.serializer()), body)

// The Files search runs from 2 characters; hits are path:line rows.
@Serializable
data class SearchHit(val path: String, val line: Int, val text: String = "")

@Serializable
data class FileHits(val hits: List<SearchHit> = emptyList(), val more: Boolean = false)

fun fileQuery(q: String): String? = q.trim().takeIf { it.length >= 2 }
fun parseSearch(body: String): FileHits = protocolJson.decodeFromString(FileHits.serializer(), body)
fun hitPlace(h: SearchHit) = "${h.path}:${h.line}"

fun parseFile(body: String): FileData = protocolJson.decodeFromString(FileData.serializer(), body)

fun shownCwd(st: StoreState): String? = st.session?.cwd?.ifEmpty {
    null
} ?: st.live.firstOrNull { it.id == st.shownId }?.cwd

fun parentOf(path: String) = path.substringBeforeLast('/', "")

data class PathCopies(val absolute: String, val relative: String?, val name: String)

// A path in full, relative to the chat's folder (null outside it) and as a
// name.
fun pathCopies(path: String, cwd: String): PathCopies {
    if (path.startsWith("~/") || (cwd.isEmpty() && !path.startsWith("/"))) {
        return PathCopies(
            path,
            null,
            path.substringAfterLast('/')
        )
    }
    val out = mutableListOf<String>()
    for (seg in (if (path.startsWith("/")) path else "$cwd/$path").split('/')) {
        if (seg == "..") out.removeLastOrNull() else if (seg.isNotEmpty() && seg != ".") out += seg
    }
    val absolute = "/" + out.joinToString("/")
    val rel = relPath(absolute, cwd)
    return PathCopies(absolute, rel.takeUnless { it == "." || it.startsWith("/") }, absolute.substringAfterLast('/'))
}

fun treeRows(
    dirs: Map<String, List<DirEntry>>,
    expanded: Set<String>,
    showHidden: Boolean
): Pair<List<TreeRow>, List<String>> {
    val rows = mutableListOf<TreeRow>()
    val missing = mutableListOf<String>()
    fun walk(p: String, depth: Int) {
        val list = dirs[p] ?: run {
            missing += p
            return
        }
        for (e in list) {
            if (e.hidden && !showHidden) continue
            val path = if (p.isEmpty()) e.name else "$p/${e.name}"
            rows += TreeRow(e.name, path, e.dir, e.hidden, depth)
            if (e.dir && path in expanded) walk(path, depth + 1)
        }
    }
    walk("", 0)
    return rows to missing
}

fun fileError(error: String) = if (error == "path outside project") "This file is outside the project folder" else error

// File icon colours, by name then extension.
enum class FileHue { Blue, Yellow, Purple, Orange, Green, Red, Pink, Cyan, Gray, Folder }

private class Kind(val hue: FileHue, val label: String? = null)

private fun re(p: String) = Regex(p, RegexOption.IGNORE_CASE)

private val BY_NAME = mapOf(
    "package.json" to Kind(FileHue.Green, "json"), "package-lock.json" to Kind(FileHue.Gray, "json"),
    "yarn.lock" to Kind(FileHue.Gray, "lock"), "pnpm-lock.yaml" to Kind(FileHue.Gray, "lock"),
    "cargo.lock" to Kind(FileHue.Gray, "lock"), "poetry.lock" to Kind(FileHue.Gray, "lock"),
    "uv.lock" to Kind(FileHue.Gray, "lock"), "go.sum" to Kind(FileHue.Gray, "lock"),
    "dockerfile" to Kind(FileHue.Blue, "docker"), "makefile" to Kind(FileHue.Gray, "make"),
    "license" to Kind(FileHue.Yellow, "lic"),
    ".gitignore" to Kind(FileHue.Gray, "git"), ".gitattributes" to Kind(FileHue.Gray, "git"),
    ".npmrc" to Kind(FileHue.Gray, "cfg"), ".nvmrc" to Kind(FileHue.Gray, "cfg"),
    ".editorconfig" to Kind(FileHue.Gray, "cfg"),
    ".prettierrc" to Kind(FileHue.Gray, "cfg"), ".eslintrc" to Kind(FileHue.Gray, "cfg"),
    "procfile" to Kind(FileHue.Gray, "proc"),
)

private val BARE = mapOf("readme" to Kind(FileHue.Gray, "readme"), "changelog" to Kind(FileHue.Gray, "log"))

private val BY_EXT = listOf(
    re("^readme\\.mdx?$") to Kind(FileHue.Blue, "readme"),
    re("\\.mdx?$") to Kind(FileHue.Blue, "md"),
    re("\\.tsx?$") to Kind(FileHue.Blue),
    re("\\.(jsx?|mjs|cjs)$") to Kind(FileHue.Yellow),
    re("\\.json[c5]?$") to Kind(FileHue.Yellow, "json"),
    re("\\.(css|scss|sass|less)$") to Kind(FileHue.Purple),
    re("\\.(html?|vue|svelte|astro)$") to Kind(FileHue.Orange),
    re("\\.py$") to Kind(FileHue.Blue),
    re("\\.go$") to Kind(FileHue.Cyan),
    re("\\.rs$") to Kind(FileHue.Orange),
    re("\\.swift$") to Kind(FileHue.Orange),
    re("\\.kts?$") to Kind(FileHue.Purple),
    re("\\.(java|rb|c|cc|cpp|h|hpp|cs)$") to Kind(FileHue.Red),
    re("\\.(sh|bash|zsh|fish|bat|ps1)$") to Kind(FileHue.Green),
    re("\\.ya?ml$") to Kind(FileHue.Purple, "yaml"),
    re("\\.(toml|ini|cfg|conf|properties)$") to Kind(FileHue.Gray, "cfg"),
    re("\\.sql$") to Kind(FileHue.Pink),
    re("\\.(png|jpe?g|gif|svg|webp|ico|bmp|avif)$") to Kind(FileHue.Purple, "img"),
    re("\\.pdf$") to Kind(FileHue.Red),
    re("\\.(zip|tar|gz|tgz|bz2|7z|rar)$") to Kind(FileHue.Gray, "zip"),
    re("\\.(lock|lockb)$") to Kind(FileHue.Gray, "lock"),
    re("\\.env(\\..*)?$") to Kind(FileHue.Gray, "env"),
    re("\\.(txt|log|csv)$") to Kind(FileHue.Gray),
    re("\\.(xml|plist|graphql|gql|prisma|proto)$") to Kind(FileHue.Orange),
)

private fun fileKind(name: String): Pair<Kind?, String> {
    val base = name.substringAfterLast('/').lowercase()
    val kind = BY_NAME[base] ?: BY_NAME[base.substringBefore('.')] ?: BY_EXT.firstOrNull {
        it.first.containsMatchIn(base)
    }?.second ?: BARE[base]
    return kind to base
}

fun fileHue(name: String) = fileKind(name).first?.hue ?: FileHue.Gray

private const val EXT_TAG_MAX = 4

fun fileTag(name: String): String {
    val (kind, base) = fileKind(name)
    kind?.label?.let { return it }
    val ext = if (base.indexOf('.') > 0) base.substringAfterLast('.') else ""
    return if (ext.isNotEmpty() && (kind != null || ext.length <= EXT_TAG_MAX)) ext else "file"
}

fun isMarkdown(path: String) = Regex("\\.(md|markdown|mdx)$", RegexOption.IGNORE_CASE).containsMatchIn(path)

// shared/build/specTasks.ts: the checkbox lines of a spec file, its progress and the prompts that start them.
data class SpecTask(val n: Int, val text: String, val done: Boolean, val doing: Boolean)

private val SPEC_DOING = Regex(" \\(in progress(?::[^)]*)?\\)$")
private val SPEC_PATH = Regex("(^|/)\\.(agentview|claude|kiro)/specs/.+\\.(md|markdown|mdx)$", RegexOption.IGNORE_CASE)
private val SPEC_TASK = Regex("^\\s*(?:[-*+]|\\d+[.)])\\s+\\[([ xX])]\\s+(.+?)\\s*$")
private val FENCE = Regex("^\\s*(`{3,}|~{3,})")

fun isSpecPath(path: String) = SPEC_PATH.containsMatchIn(path)

private val KIRO_FOLDER = Regex("(?:^|/)\\.kiro/specs/([^/]+)/")

fun specSlug(path: String) =
    KIRO_FOLDER.find(path)?.groupValues?.get(1) ?: path.substringAfterLast('/').replace(Regex("\\.\\w+$"), "")

private fun taskLines(markdown: String): List<Pair<String, MatchResult?>> {
    var fence = ""
    return markdown.split(Regex("\r?\n")).map { line ->
        val mark = FENCE.find(line)?.groupValues?.get(1)
        if (mark != null) {
            fence = when {
                fence.isEmpty() -> mark
                mark[0] == fence[0] && mark.length >= fence.length -> ""
                else -> fence
            }
        }
        line to (if (fence.isEmpty() && mark == null) SPEC_TASK.find(line) else null)
    }
}

fun specTasks(markdown: String): List<SpecTask> {
    val tasks = mutableListOf<SpecTask>()
    for ((_, m) in taskLines(markdown)) {
        if (m != null) {
            val done = m.groupValues[1] != " "
            val doing = !done && SPEC_DOING.containsMatchIn(m.groupValues[2])
            tasks += SpecTask(tasks.size + 1, m.groupValues[2].replace(SPEC_DOING, ""), done, doing)
        }
    }
    return tasks
}

fun withoutOpenTasks(markdown: String) = taskLines(
    markdown
).filter { (_, m) -> m == null || m.groupValues[1] != " " }.joinToString("\n") { it.first }

fun specProgress(tasks: List<SpecTask>): String {
    val doing = tasks.count { it.doing }
    return "${tasks.count { it.done }} of ${tasks.size} done" + if (doing > 0) " · $doing in progress" else ""
}

fun startTaskPrompt(t: SpecTask, path: String) =
    "Do task ${t.n} in $path: ${t.text}. While you work, append \" (in progress)\" to its line. When done, tick " +
        "its box and remove that suffix in one edit before moving on."

fun specPrompt(request: String) =
    "Write a spec for the request below in .agentview/specs/<slug>.md with three sections: " +
        "Requirements (each starts its line with a short id such as R1, and has testable acceptance " +
        "criteria), Design, and Tasks (`- [ ]` lines, each one small step). Say exactly what is meant: when " +
        "the request can be read in two ways, ask me first. A task line names one outcome and ends with the " +
        "ids it covers, as in \"(R1, R3)\". Indented under it: \"Files:\" with the files it changes, " +
        "\"Screens:\" with each screen it changes by name, if any, and \"Done when:\" with the check that " +
        "proves it. Never write \"every changed screen\", \"the docs\" or \"final checks\" as a task: each " +
        "task updates its own docs and takes its own pictures. " +
        "When the " +
        "change has a process or flow of three or more steps, put one Mermaid flowchart of it (at most about 15 " +
        "nodes, labels of a few words) at the top of Design. Do not change any code; stop for review when the spec " +
        "is written. When the tasks are done later, tick each box right after finishing it (one edit per task) and " +
        "mark the one you are on with \" (in progress)\".\n\nRequest: $request"

// The composer text for lines picked in a file, `path:start-end` and the lines as a quote.
fun linesQuote(path: String, start: Int, end: Int, text: String): String {
    val where = if (start == end) "$start" else "$start-$end"
    val lines = text.trimEnd('\n').split('\n').map { if (it.isBlank()) ">" else "> ${it.trimEnd()}" }
    return "`$path:$where`\n" + lines.joinToString("\n")
}

// The path as an @ mention for the composer, relative to the chat's
// folder when it can be.
fun mentionOf(path: String, cwd: String): String = pathCopies(path, cwd).let { fileMention(it.relative ?: it.absolute) }

// Without the quotes the agent reads the path up to its first space.
fun fileMention(path: String): String = if (path.any { it.isWhitespace() }) "@\"$path\"" else "@$path"
