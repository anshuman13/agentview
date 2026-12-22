package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.ui.plural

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

fun memoryWhere(f: MemoryFile, cwd: String): String {
    if (f.path.substringBeforeLast('/') == cwd) return "Repo instructions"
    val account = f.path.split('/').lastOrNull { it.startsWith(".claude") || it == ".codex" } ?: ""
    return if (f.path.contains("/memory/")) "Memory · $account" else "Global instructions · $account"
}

// "Rules and 6 memory files", what a folder's row says.
fun folderMeta(folder: MemoryFolder): String {
    val (rules, memory) = folder.files.partition { it.path.substringBeforeLast('/') == folder.path }
    val files = plural(memory.size, "memory file")
    return when {
        memory.isEmpty() -> "Rules"
        rules.isEmpty() -> files
        else -> "Rules and $files"
    }
}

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
