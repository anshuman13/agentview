package no.pradhan.agentview.nativeapp.codex.memory

import no.pradhan.agentview.nativeapp.chat.transcript.MEMORY_FILE
import no.pradhan.agentview.nativeapp.chat.transcript.isMemoryIndex
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.RETIRE_AFTER
import no.pradhan.agentview.nativeapp.codex.wiki.restatedClaim
import no.pradhan.agentview.nativeapp.codex.wiki.shortDate
import no.pradhan.agentview.nativeapp.codex.wiki.similarClaim

data class MemoryMark(val mark: String, val claim: String)

private fun isMemoryFile(path: String) = MEMORY_FILE.containsMatchIn(path) && !isMemoryIndex(path)

// What your memories say of a memory file (never an instruction file or MEMORY.md). Conflicts when it repeats a memory
// you rejected, else In wiki when a current memory restates it, else Stale when it has not changed in RETIRE_AFTER.
fun memoryMark(file: MemoryFile, facts: List<Row>, profile: String, now: Long): MemoryMark? {
    val marked = isMemoryFile(file.path)
    val texts = if (marked) listOf(file.description, file.text).filter { it.isNotEmpty() } else emptyList()
    val rejected = facts.filter {
        !it.deleted && it.str("state") == "rejected" && it.profile == profile && it.str("page_id").isNullOrEmpty()
    }
    fun mark(name: String, find: (String) -> Row?) =
        texts.firstNotNullOfOrNull(find)?.let { MemoryMark(name, it.str("text") ?: "") }
    return mark("Conflicts") { t -> similarClaim(t, rejected) { it.str("text") ?: "" } }
        ?: mark("In wiki") { restatedClaim(it, facts, profile) }
        ?: MemoryMark("Stale", "").takeIf { marked && file.at > 0 && now - file.at > RETIRE_AFTER }
}

fun markLine(m: MemoryMark, at: Long, now: Long) = when (m.mark) {
    "Conflicts" -> "Similar to a claim you rejected: ${m.claim}"
    "In wiki" -> "Also in the wiki: ${m.claim}"
    else -> "Not changed since ${shortDate(at, now)}"
}
