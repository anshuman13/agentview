package no.pradhan.agentview.nativeapp.chat.chats

import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.LiveTodos
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatsLogicTest {
    private fun asks(id: String, at: Long) = LiveChat(id, running = true, pending = 1, lastActive = at)
    private fun runs(id: String, at: Long = 0) = LiveChat(id, title = id, running = true, lastActive = at)
    private fun done(id: String, at: Long) = LiveChat(id, sessionId = id, lastActive = at)
    private fun ids(chats: List<LiveChat>, seen: Map<String, Long> = emptyMap()) = openChats(chats, seen).map { it.id }

    @Test fun needsYouThenFinishedThenRunning() {
        val chats = listOf(
            runs("run-b", 90),
            runs("run-a", 80),
            done("old", 40),
            done("new", 50),
            done("read", 10),
            LiveChat("idle"),
            asks("later", 70),
            asks("first", 60),
            LiveChat("build", run = LiveRun("r", needsYou = true), lastActive = 65)
        )
        val seen = mapOf("old" to 20L, "new" to 20L, "read" to 20L)
        assertEquals(listOf("first", "build", "later", "new", "old", "run-a", "run-b"), ids(chats, seen))
    }

    @Test fun afterAnAnswerTheNextWaitingChatIsOnTop() {
        assertEquals(listOf("a", "b", "c"), ids(listOf(asks("b", 2), runs("c"), asks("a", 1))))
        assertEquals(listOf("b", "a", "c"), ids(listOf(asks("b", 2), runs("c"), runs("a", 3))))
    }

    @Test fun aRunningRowSaysItsProgressAndWhatItDoes() {
        fun line(c: LiveChat) = openChats(listOf(c), emptyMap()).single().line()
        val build = runs("b").copy(
            run = LiveRun("r", progress = "7 of 18"),
            agentList = listOf(LiveAgent("1", "Draw the table"), LiveAgent("2", "Sort the rows"))
        )
        assertEquals("7 of 18 done · Draw the table, 1 more", line(build))
        val todos = runs("t").copy(status = "Reading list.ts", todos = LiveTodos(2, 5))
        assertEquals("2 of 5 done · Reading list.ts", line(todos))
        assertEquals("7 of 18 done · Writing the tests", line(build.copy(now = LiveNow("Writing the tests"))))
        assertEquals("Working", line(runs("w")))
    }

    private var trail = ChatTrail()
    private val all = setOf("me", "a", "b", "c")
    private fun swipe(rows: List<String>, next: Boolean = true, open: Set<String> = all): String? {
        val step = stepChat(trail, trail.at ?: "me", rows, open, next) ?: return null
        trail = step
        return step.at
    }

    @Test fun swipesGoThroughEveryRowAndBack() {
        assertEquals("a", swipe(listOf("a", "b", "c")))
        // a was finished, so opening it took it off the rows.
        assertEquals("b", swipe(listOf("b", "c")))
        assertEquals("a", swipe(listOf("b", "c"), next = false))
        assertEquals("me", swipe(listOf("b", "c"), next = false))
        assertEquals("c", swipe(listOf("b", "c"), next = false))
    }

    @Test fun afterAnAnswerTheNextSwipeGoesToTheNextWaitingChat() {
        assertEquals("a", swipe(listOf("a", "b", "c")))
        // a was answered and runs now, so it is last.
        assertEquals("b", swipe(listOf("b", "c", "a")))
        assertEquals("c", swipe(listOf("c", "a", "b")))
        // Every row was shown: from the top again.
        assertEquals("a", swipe(listOf("a", "b", "c")))
    }

    @Test fun aSwipeSkipsClosedChatsAndStartsOverAfterAnotherWayThere() {
        swipe(listOf("a", "b"))
        swipe(listOf("a", "b"))
        assertEquals("me", swipe(listOf("b"), next = false, open = setOf("me", "b")))
        assertEquals("c", stepChat(ChatTrail(listOf("me", "a"), "a"), "b", listOf("c"), setOf("a", "c"), true)?.at)
        assertNull(stepChat(ChatTrail(), "me", emptyList(), setOf("me"), true))
    }
}
