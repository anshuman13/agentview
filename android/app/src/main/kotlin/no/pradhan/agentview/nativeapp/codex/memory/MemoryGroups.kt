package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.wiki.currentClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals
import no.pradhan.agentview.nativeapp.codex.wiki.pastAge
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords

@Serializable
data class FolderFile(val path: String, val name: String, val description: String = "")

// A folder of `GET /api/memory/folders`.
@Serializable
data class MemoryFolder(val path: String, val files: List<FolderFile>)

// The Memory page's groups, in the order they show. The page hides an empty one.
class MemoryGroups(
    // Needs your OK, newest first.
    val waiting: List<Row>,
    // You: pinned first, then newest.
    val yours: List<Row>,
    // Still true?: over 90 days old and not used lately, oldest first.
    val stale: List<Row>,
    val projects: List<MemoryFolder>,
    val retired: List<Row>
)

// Checked by shared/fixtures/memory-groups.json. `facts` are those of the work or personal filter. A search keeps the
// claims with every word, and the folders where the path or one file has them all.
fun memoryGroups(facts: List<Row>, folders: List<MemoryFolder>, query: String, now: Long): MemoryGroups {
    val words = queryWords(query)
    fun hit(vararg texts: String?) = words.isEmpty() || matchesWords(words, *texts)
    fun mine(f: Row) = f.str("page_id").isNullOrEmpty() && hit(f.str("text"))
    val current = currentClaims(facts)
    val (stale, yours) = liveRows(facts).filter { mine(it) && current(it) }.partition { pastAge(it, now) }
    return MemoryGroups(
        waiting = pageProposals(facts, null).filter(::mine),
        yours = yours.sortedWith(
            compareBy<Row> { (it.long("pinned") ?: 0L) == 0L }.thenByDescending { it.long("at") ?: 0L }
        ),
        stale = stale.sortedBy { it.long("at") ?: 0L },
        projects = folders.filter { f -> hit(f.path) || f.files.any { hit(it.name, it.description) } }
            .sortedWith(compareBy({ it.path.substringAfterLast('/').lowercase() }, { it.path })),
        retired = facts.filter { !it.deleted && it.str("state") == "retired" && mine(it) }
            .sortedByDescending { it.long("at") ?: 0L }
    )
}
