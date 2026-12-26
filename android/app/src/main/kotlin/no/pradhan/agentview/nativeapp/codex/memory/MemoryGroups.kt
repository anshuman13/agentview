package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.wiki.currentClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords

@Serializable
data class FolderFile(val path: String, val name: String, val description: String = "")

// A folder of `GET /api/memory/folders`.
@Serializable
data class MemoryFolder(val path: String, val files: List<FolderFile>)

// What All memories lists, by what it is.
class MemoryGroups(
    // Waiting for you, newest first.
    val waiting: List<Row>,
    // What chats are told: pinned first, then newest.
    val yours: List<Row>,
    val projects: List<MemoryFolder>,
    val retired: List<Row>
)

// Checked by shared/fixtures/memory-groups.json. `facts` are those of the work or personal filter. A search keeps the
// claims with every word, and the folders where the path or one file has them all.
fun memoryGroups(facts: List<Row>, folders: List<MemoryFolder>, query: String): MemoryGroups {
    val words = queryWords(query)
    fun hit(vararg texts: String?) = words.isEmpty() || matchesWords(words, *texts)
    fun mine(f: Row) = f.str("page_id").isNullOrEmpty() && hit(f.str("text"))
    val current = currentClaims(facts)
    return MemoryGroups(
        waiting = pageProposals(facts, null).filter(::mine),
        yours = liveRows(facts).filter { mine(it) && current(it) }.sortedWith(
            compareBy<Row> { (it.long("pinned") ?: 0L) == 0L }.thenByDescending { it.long("at") ?: 0L }
        ),
        projects = folders.filter { f -> hit(f.path) || f.files.any { hit(it.name, it.description) } }
            .sortedWith(compareBy({ it.path.substringAfterLast('/').lowercase() }, { it.path })),
        retired = facts.filter { !it.deleted && it.str("state") == "retired" && mine(it) }
            .sortedByDescending { it.long("at") ?: 0L }
    )
}
