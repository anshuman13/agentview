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
        open("works", 30).copy(running = true),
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

    private fun shape(list: List<SessionEntry>) =
        list.map { e -> e.chat.id + e.builds.joinToString("") { ">" + it.chat.id } }

    @Test fun aBuildThatRunsShowsOnTheChatThatStartedIt() {
        val build = open("build", 40).copy(running = true, spawnedBy = "parent")
        val list = chatList(sessionGroups(live.filter { it.id != "build" } + build, ws), 0)
        assertEquals("parent>build", shape(list.working).first())
        assertEquals(ChatState.Running, list.working.first().mark())
        // Its chat is gone from the list, so it has its own row.
        val alone = sessionGroups(listOf(build.copy(spawnedBy = "gone")), Workspace())
        assertEquals(listOf("build"), shape(chatList(alone, 0).working))
    }

    @Test fun aChatIsInOneGroupOfTheList() {
        val list = chatList(groups, 0)
        assertEquals(listOf("build", "stopped", "asks"), ids(list.needs.rows))
        assertEquals(listOf("pin"), ids(list.pinned))
        assertEquals(listOf("works"), ids(list.working))
        assertEquals(listOf("open", "broke", "seen"), ids(list.earlier))
        assertEquals(listOf("/w/shop"), list.projects)
    }

    @Test fun searchFindsTheWordsInOneProject() {
        assertEquals(emptyList<String>(), ids(foundChats(groups, " ", null)))
        assertEquals(listOf("quiet"), ids(foundChats(groups, "shop QUI", null)))
        assertEquals(groups.all.size, foundChats(groups, "", "/w/shop").size)
        assertEquals(emptyList<String>(), ids(foundChats(groups, "quiet", "/w/other")))
    }
}
