package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.Serializable

// A file of `GET /api/memory`; `rules` marks the folder's own CLAUDE.md or AGENTS.md, which can be edited, not
// forgotten.
@Serializable
data class MemoryFile(
    val path: String,
    val name: String,
    val description: String = "",
    val text: String = "",
    val editable: Boolean = false,
    val rules: Boolean = false,
    val at: Long = 0
)

// What the list of a folder calls its file: rules by whom they are for, and a memory file by its name. Checked by
// shared/fixtures/memory-files.json.
fun memoryTitle(file: MemoryFile, folder: String, all: List<MemoryFile>): String {
    fun own(f: MemoryFile) = f.path.substringBeforeLast('/') == folder
    fun memory(f: MemoryFile) = "/memory/" in f.path && !f.rules
    val mine = own(file)
    val title = if (mine) "Rules of the folder" else "Rules of every folder"
    val which = if (mine) file.path.substringAfterLast('/') else folderOf(file.path)
    return when {
        memory(file) -> file.name
        all.count { !memory(it) && own(it) == mine } > 1 -> "$title, $which"
        else -> title
    }
}

private fun folderOf(path: String) = path.substringBeforeLast('/').substringAfterLast('/')

// The repo CLAUDE.md with one more bullet; null when the rule is empty.
fun appendRule(text: String, rule: String): String? {
    val line = rule.trim().replace(Regex("\\s+"), " ")
    if (line.isEmpty()) return null
    val head = if (text.isNotEmpty() && !text.endsWith("\n")) "$text\n" else text
    return "$head- $line\n"
}

// The instruction file a first rule creates: the one the chat's agent reads, as a path in the folder.
fun ruleFile(
    cwd: String,
    files: List<String>
): String = files.firstOrNull()?.takeIf { it.startsWith("$cwd/") }?.removePrefix("$cwd/") ?: "CLAUDE.md"
