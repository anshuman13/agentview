package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.Worktree
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FoldersTest {
    private val repos = listOf(Repo("agentview", "/w/agentview"), Repo("shop", "/w/shop"))
    private val trees = listOf(Worktree("t1", "/w/shop", "/wt/shop-x", "x"))
    private fun live(
        id: String,
        cwd: String,
        sid: String? = id,
        running: Boolean = false,
        pending: Int = 0,
        active: Long = 1,
        title: String = id
    ) =
        LiveChat(
            id,
            title = title,
            cwd = cwd,
            running = running,
            pending = pending,
            lastActive = active,
            sessionId = sid
        )
    private fun saved(id: String, cwd: String, at: Long = 1, title: String = id) = SavedSession(
        id,
        title,
        cwd,
        null,
        at
    )

    @Test
    fun foldersResolveWorktreesAndNestedDirectories() {
        assertEquals("/w/shop", folderKey("/wt/shop-x/sub", repos, trees))
        assertEquals("/w/agentview", folderKey("/w/agentview/server", repos, trees))
        assertEquals("/else/where", folderKey("/else/where", repos, trees))
        assertEquals("agentview", folderName("/w/agentview"))
    }

    @Test
    fun projectsAreTheWaitingOnesThenTheNewest() {
        val ws = Workspace(repos + Repo("empty", "/w/empty"), trees, listOf(saved("s1", "/w/agentview", 50)))
        val waits = live("l2", "/wt/shop-x", pending = 1, active = 20)
        assertEquals(listOf("shop", "agentview", "empty"), groupByRepo(listOf(waits), ws).map { it.name })
        assertEquals(listOf("agentview", "shop", "empty"), groupByRepo(emptyList(), ws).map { it.name })
    }

    @Test
    fun subChatsFoldIntoTheirRootRowEverywhere() {
        val sub = SavedSession("k2", "task", "/w/agentview", null, 30, parentId = "k1", via = "build")
        val ws = Workspace(
            repos,
            trees,
            groupChats(listOf(saved("k1", "/w/agentview", 10, "build chat"), sub)),
            listOf("k2")
        )
        assertEquals(listOf("k1"), ws.saved.map { it.sessionId })
        assertEquals("1 task", ws.saved[0].subs)
        assertEquals(30L, ws.saved[0].lastModified)
        val open = live("c", "/w/agentview", sid = "k2", active = 40, pending = 1)
        assertEquals(listOf("k1"), rowPins(ws))
        val row = sessionGroups(listOf(live("old", "/w/agentview", sid = "k1", active = 50), open), ws).all.single()
        assertEquals("c" to "k1", row.chat.id to row.sessionId)
        assertEquals(true, row.pinned)
        assertEquals(setOf("k1", "k2"), mutedIds(setOf("k1"), ws.saved))
        val marked = ws.saved.withMark(ServerMessage.Seen("k1", unseen = true, failed = false))
        assertEquals(ChatState.Done, everyChat(emptyList(), marked).single().needsState())
        // The open chat on the sub-chat stands for the row.
        assertEquals(listOf("c"), everyChat(listOf(open), marked).map { it.id })
    }

    @Test
    fun openBuildChatFoldsIntoItsParentRowWithItsState() {
        val rows = groupChats(
            listOf(
                saved("p", "/w/shop", at = 10),
                saved("b", "/w/shop", at = 20).copy(spawnedBy = "p", startedAt = 15),
                saved("b1", "/w/shop", at = 30).copy(parentId = "b", via = "build", startedAt = 25),
            )
        )
        assertEquals(
            listOf(listOf("p", "1 build", listOf("p"), listOf("b", "b1"))),
            rows.map { listOf(it.sessionId, it.subs, it.members, it.buildMembers) }
        )
        val ws = Workspace(repos, trees, rows)
        val g = sessionGroups(listOf(live("b1", "/w/shop", pending = 1)), ws)
        assertEquals(listOf("b1"), g.needs.map { it.chat.id })
        assertEquals(listOf("p"), g.earlier.map { it.chat.id })
        assertEquals(false, unlistedBuild(listOf(live("b1", "/w/shop").copy(spawnedBy = "p")), rows))
        assertEquals(true, unlistedBuild(listOf(live("new", "/w/shop").copy(spawnedBy = "p")), rows))
        assertEquals(false, unlistedBuild(listOf(live("new", "/w/shop")), rows))
        val fresh = live("new", "/w/shop", running = true).copy(sessionId = null, spawnedBy = "p")
        assertEquals("p", buildOfLive(rows)(fresh))
        assertEquals("p", buildOfLive(rows)(fresh.copy(spawnedBy = "b1")))
        // The build has a mark of its own.
        val marked = rows.withMark(ServerMessage.Seen("b", unseen = true, failed = false))
        val every = everyChat(emptyList(), marked)
        assertEquals(listOf("b" to 30L), every.map { it.id to it.lastActive })
        assertEquals(emptyList<LiveChat>(), everyChat(listOf(live("b1", "/w/shop")), marked).filter { it.unseen })
    }

    @Test
    fun keepsABuildChatFoldedBetweenTasks() {
        val rows = groupChats(
            listOf(
                saved("p", "/w/shop", at = 10),
                saved("b", "/w/shop", at = 20).copy(spawnedBy = "p", startedAt = 15),
            )
        )
        val ws = Workspace(repos, trees, rows)
        for (sid in listOf(null, "b2")) {
            val c = live("b2", "/w/shop", running = true).copy(sessionId = sid, firstSession = "b")
            assertEquals(true, sessionGroups(listOf(c), ws).working.single().build)
        }
    }

    @Test
    fun startedFromLinksABuildToTheChatThatStartedIt() {
        val rows = groupChats(
            listOf(
                SavedSession("p", "Plan the trip", "/w"),
                SavedSession("p1", "Plan the trip", "/w", parentId = "p"),
                SavedSession("b", "Build: trip", "/w", spawnedBy = "p1"),
                SavedSession("b1", "Build: trip", "/w", parentId = "b"),
                SavedSession("x", "Other", "/w"),
            )
        )
        assertEquals(StartedFrom("Started from Plan the trip", "p"), startedFrom(rows, "b"))
        assertEquals(StartedFrom("Started from Plan the trip", "p"), startedFrom(rows, "b1"))
        assertNull(startedFrom(rows, "x"))
        assertNull(startedFrom(rows, "p1"))
        assertNull(startedFrom(rows, null))
        assertEquals(
            StartedFrom("Started from another chat", "gone"),
            startedFrom(listOf(SavedSession("b", "B", "/w", spawnedBy = "gone")), "b")
        )
    }
}
