package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.SavedSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ListLogicTest {
    private fun saved(id: String, at: Long, builds: List<String>? = null) =
        SavedSession(id, id, "/w/shop", lastModified = at, buildMembers = builds)

    private fun open(id: String, at: Long = 1) =
        LiveChat(id, title = id, cwd = "/w/shop", lastActive = at, sessionId = id)

    private val live = listOf(
        open("asks", 9).copy(pending = 1),
        open("stopped", 8).copy(run = LiveRun("x", needsYou = true)),
        open("build", 7).copy(pending = 1, spawnedBy = "parent"),
        open("works").copy(running = true),
        open("agents").copy(agents = 1),
        open("hangs", 4).copy(running = true, stalled = true),
        open("quiet", 6),
        open("seen", 5).copy(failed = true),
        open("open", 20).copy(unseen = true)
    )
    private val ws = Workspace(
        saved = listOf(
            saved("parent", 3, listOf("build")),
            saved("old", 2),
            saved("pin", 1),
            saved("read", 10).copy(unseen = true),
            saved("broke", 11).copy(unseen = true, failed = true),
            // The rows of open chats.
            saved("quiet", 6),
            saved("open", 19)
        ),
        pins = listOf("pin")
    )
    private val groups = sessionGroups(live, ws)

    private fun ids(list: List<SessionEntry>) = list.map { it.chat.id }

    @Test fun eachGroupHasItsChatsInOrder() {
        assertEquals(listOf("build", "stopped", "asks"), ids(groups.needs))
        assertEquals(listOf("agents", "works"), ids(groups.working))
        // Failed chats first, as Home does not show them.
        assertEquals(listOf("broke", "open", "read"), ids(groups.ready))
        assertEquals(listOf("pin", "quiet", "seen", "hangs", "parent", "old"), ids(groups.earlier))
    }

    @Test fun everyChatIsInExactlyOneGroup() {
        val every = (live.map { it.id } + ws.saved.map { it.sessionId }).toSet()
        assertEquals(every.size, groups.all.size)
        assertEquals(every, ids(groups.all).toSet())
        assertEquals(groups.all.size, groups.all.map { it.key }.toSet().size)
    }

    @Test fun aBuildHasARowOnlyWhileItHasAState() {
        assertTrue(groups.needs.first { it.chat.id == "build" }.build)
        val done = sessionGroups(listOf(open("build").copy(spawnedBy = "parent")), ws)
        assertEquals(emptyList<String>(), ids(done.all).filter { it == "build" })
        assertTrue(done.earlier.first { it.chat.id == "parent" }.hasBuilds(live))
    }

    @Test fun earlierKeepsItsOrderAndANewChatGoesFirst() {
        val held = groups.earlier.map { it.heldKey }
        val later = live.map { if (it.id == "hangs") it.copy(running = false, lastActive = 99) else it }
        assertEquals(ids(groups.earlier), ids(sessionGroups(later, ws, held).earlier))
        // Read by you, so it leaves Ready for you.
        val read = live.map { if (it.id == "open") it.copy(unseen = false) else it }
        val want = listOf("pin", "open", "quiet", "seen", "hangs", "parent", "old")
        assertEquals(want, ids(sessionGroups(read, ws, held).earlier))
    }

    private fun shape(list: List<ProjectGroup>) =
        list.associate { g -> g.name to g.rows.map { e -> e.chat.id + e.builds.joinToString("") { ">" + it.chat.id } } }

    @Test fun aBuildStandsUnderTheChatThatStartedIt() {
        val group = projectGroups(groups, emptyList()).single()
        // The parent is quiet itself, but its build needs you.
        val rows = shape(listOf(group)).getValue("shop")
        assertEquals(setOf("stopped", "asks", "parent>build"), rows.take(3).toSet())
        assertTrue("build" !in rows)
        // Its chat is gone from the list, so it has its own row.
        val alone = sessionGroups(listOf(open("build").copy(pending = 1, spawnedBy = "gone")), Workspace())
        assertEquals(mapOf("shop" to listOf("build")), shape(projectGroups(alone, emptyList())))
    }

    @Test fun aChatSaysHowManyBuildsItStarted() {
        fun build(id: String, by: String) = saved(id, 2).copy(spawnedBy = by)
        val chats = listOf("none", "one", "two").map { saved(it, 1) }
        val rows = groupChats(chats + build("a", "one") + build("b", "two") + build("c", "two"))
        fun lines(live: List<LiveChat>) = projectGroups(sessionGroups(live, Workspace(saved = rows)), emptyList())
            .flatMap { it.rows }.associate { it.chat.id to it.buildsLine() }
        // One of two waits: the other has no row, and still counts.
        val waits = open("b").copy(pending = 1, spawnedBy = "two")
        val want = mapOf("none" to null, "one" to "1 build", "two" to "2 builds")
        assertEquals(want, lines(listOf(waits)))
        // Just started, so not in the saved list yet.
        val new = open("new").copy(sessionId = null, running = true, spawnedBy = "none")
        assertEquals(want + ("none" to "1 build"), lines(listOf(waits, new)))
    }

    @Test fun aRepoNamedAfterAnotherIsInItsGroup() {
        fun chat(id: String, cwd: String, at: Long) = LiveChat(id, title = id, cwd = cwd, lastActive = at)
        val chats = listOf(
            chat("kit", "/w/kit", 1),
            chat("web", "/w/kit-web", 5),
            chat("kitchen", "/w/kitchen", 4),
            chat("far", "/other/kit-web", 3)
        )
        val made = projectGroups(sessionGroups(chats, Workspace()), emptyList())
        assertEquals(listOf("/w/kit", "/w/kitchen", "/other/kit-web"), made.map { it.key })
        assertEquals(listOf("web", "kit"), ids(made.first().rows))
    }

    @Test fun projectsKeepTheirOrderUnlessOneNeedsYou() {
        fun chat(id: String, at: Long) = LiveChat(id, title = id, cwd = "/w/$id", lastActive = at)
        fun keys(chats: List<LiveChat>, held: List<String> = emptyList()) =
            projectGroups(sessionGroups(chats, Workspace()), emptyList(), held).map { it.name }
        val chats = listOf(chat("a", 1).copy(running = true), chat("b", 3), chat("c", 2))
        assertEquals(listOf("a", "b", "c"), keys(chats))
        val later = listOf(chat("a", 1), chat("b", 3), chat("c", 9))
        assertEquals(listOf("a", "b", "c"), keys(later, listOf("/w/a", "/w/b", "/w/c")))
        val asks = later.map { if (it.id == "c") it.copy(pending = 1) else it }
        assertEquals(listOf("c", "a", "b"), keys(asks, listOf("/w/a", "/w/b", "/w/c")))
    }

    @Test fun searchFindsTheWordsInOneProject() {
        assertEquals(emptyList<String>(), ids(foundChats(groups, " ", null)))
        assertEquals(listOf("quiet"), ids(foundChats(groups, "shop QUI", null)))
        assertEquals(groups.all.size, foundChats(groups, "", "/w/shop").size)
        assertEquals(emptyList<String>(), ids(foundChats(groups, "quiet", "/w/other")))
    }
}
