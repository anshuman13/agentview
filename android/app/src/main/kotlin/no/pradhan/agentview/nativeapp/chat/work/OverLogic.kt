package no.pradhan.agentview.nativeapp.chat.work

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.sessions.startedFrom

// Where a build or side chat stands: the chat it belongs to and its place among that chat's others, oldest first.
data class Over(
    val parent: String,
    val title: String,
    val at: Int = 1,
    val of: Int = 1,
    val prev: String? = null,
    val next: String? = null,
    val side: Boolean = false
)

const val ANOTHER_CHAT = "another chat"

// Which chat every open build and side chat belongs to: the live list knows it for a new one, the saved list after a
// restart.
class Families(private val saved: List<SavedSession>, private val live: List<LiveChat>) {
    private val rows = rowsById(saved)

    private fun rowOf(c: LiveChat) = rows[c.sessionId] ?: rows[c.firstSession]

    private fun sideOf(c: LiveChat): String? = c.sideOf ?: rowOf(c)?.sideOf

    private fun buildOf(c: LiveChat): String? =
        startedFrom(saved, c.sessionId)?.sessionId ?: startedFrom(saved, c.firstSession)?.sessionId ?: c.spawnedBy

    private fun sessions(id: String) = rows[id]?.members.orEmpty().toSet() + id

    private fun sessions(c: LiveChat) = listOfNotNull(c.sessionId, c.firstSession).flatMapTo(mutableSetOf(), ::sessions)

    // Its side chats and the builds it started.
    fun childrenOf(c: LiveChat): List<LiveChat> {
        val mine = sessions(c)
        return live.filter { it.id != c.id && (sideOf(it) ?: buildOf(it)) in mine }
    }

    fun over(c: LiveChat): Over? {
        val side = sideOf(c)
        val parent = side ?: buildOf(c) ?: return null
        val mine = sessions(parent)
        val group = live.filter { (if (side != null) sideOf(it) else buildOf(it)) in mine }.map { it.id }
        val at = group.indexOf(c.id)
        val open = live.firstOrNull { it.sessionId in mine || it.firstSession in mine }
        return Over(
            parent,
            open?.title?.ifBlank { null } ?: rows[parent]?.title?.ifBlank { null } ?: ANOTHER_CHAT,
            maxOf(at, 0) + 1,
            maxOf(group.size, 1),
            group.getOrNull(at - 1),
            if (at < 0) null else group.getOrNull(at + 1),
            side != null
        )
    }
}
