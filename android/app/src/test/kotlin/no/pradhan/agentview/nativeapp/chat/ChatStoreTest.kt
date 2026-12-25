package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.CommandInfo
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.parseMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class ChatStoreTest {
    private fun ev(id: String, text: String = "") = ChatEvent(id, "assistant", text = text)
    private fun init(chat: String, vararg events: ChatEvent) = ServerMessage.Init(chat, events.toList(), 0)

    @Test
    fun cacheKeepsEightMostRecentChats() {
        val c = RecentChats()
        for (i in 1..10) c.put("c$i", listOf(ev("e$i")), 0)
        assertEquals((3..10).map { "c$it" }, c.ids)
        assertNull(c.get("c1"))
        c.put("c3", listOf(ev("n")), 0)
        assertEquals("c3", c.ids.last())
    }

    @Test
    fun cacheTrimsToWindowAndCountsEarlier() {
        val c = RecentChats()
        c.put("a", (1..200).map { ev("e$it") }, 5)
        assertEquals(ROW_WINDOW, c.get("a")!!.events.size)
        assertEquals(55, c.get("a")!!.earlier)
        assertEquals("e51", c.get("a")!!.events.first().id)
    }

    @Test
    fun newEventTrimsHeldRowsOnlyWhileAtLatest() {
        val s = ChatStore()
        s.show("a")
        s.handle(ServerMessage.Init("a", (1..4 * ROW_WINDOW + 100).map { ev("e$it") }, 0))
        s.handle(ServerMessage.Event(ev("n1")))
        assertEquals(4 * ROW_WINDOW + 101, s.state.value.events.size)
        s.atLatest = true
        s.handle(ServerMessage.Event(ev("n2")))
        assertEquals(2 * ROW_WINDOW, s.state.value.events.size)
        assertEquals("n2", s.state.value.events.last().id)
        assertEquals(2 * ROW_WINDOW + 102, s.state.value.earlier)
    }

    // A request you put off is out of the way until its time, or until you answer it on this phone.
    @Test
    fun aRequestYouPutOffAsksAgainInItsPlace() {
        val s = ChatStore()
        val ask = { id: String, until: Long? -> Pending.Question(id, emptyList(), until) }
        val open = { s.state.value.pending.map { it.id } }
        s.show("a")
        s.handle(ServerMessage.Init("a", emptyList(), 0, pending = listOf(ask("q1", null), ask("q2", null))))
        s.handle(ServerMessage.PendingAdded(ask("q1", 900)))
        assertEquals(listOf("q2") to 900L, open() to s.state.value.later)
        s.answerNow("a")
        assertEquals(listOf("q1", "q2") to null, open() to s.state.value.later)
        s.show("b")
        s.show("a")
        s.handle(ServerMessage.Init("a", emptyList(), 0, pending = listOf(ask("q1", 900), ask("q2", null))))
        assertEquals(listOf("q2"), open())
        s.handle(ServerMessage.PendingAdded(ask("q1", null)))
        assertEquals(listOf("q1", "q2") to null, open() to s.state.value.later)
        s.handle(ServerMessage.Resolved("q1"))
        assertEquals(listOf("q2"), open())
    }

    @Test
    fun initForAnotherChatIsIgnoredAfterAView() {
        val s = ChatStore()
        s.show("a")
        s.handle(init("z", ev("9")))
        assertEquals(0, s.state.value.events.size)
        s.handle(init("a", ev("1")))
        assertNotNull(s.state.value.events.firstOrNull())
    }

    @Test
    fun aSentMessageShowsInTheChatTheServerOpened() {
        val s = ChatStore()
        s.handle(init("a", ev("1")))
        s.send(s.wanted, ChatEvent("p", "user", text = "Hi"))
        assertEquals(listOf("1", "p"), s.state.value.events.map { it.id })
        s.handle(ServerMessage.Event(ChatEvent("p", "user", text = "Hi")))
        assertEquals(emptyList<Outgoing>(), s.state.value.outgoing)
    }

    @Test
    fun liveMessageEvictsClosedChatsFromCache() {
        val s = ChatStore()
        s.show("a")
        s.handle(init("a", ev("1")))
        s.show("b")
        s.handle(ServerMessage.Live(listOf(LiveChat("b"))))
        assertNull(s.cache.get("a"))
        assertEquals(listOf("b"), s.state.value.live.map { it.id })
    }

    @Test
    fun sessionUpdatesOnlyApplyToTheShownChat() {
        val s = ChatStore()
        s.show("a")
        s.handle(ServerMessage.Init("a", listOf(ev("1")), 0, SessionInfo(id = "a", model = "x")))
        s.handle(ServerMessage.SessionUpdate(SessionInfo(id = "other", model = "y")))
        assertEquals("x", s.state.value.session?.model)
        s.handle(ServerMessage.SessionUpdate(SessionInfo(id = "a", model = "z")))
        assertEquals("z", s.state.value.session?.model)
    }

    @Test
    fun sessionUpdateKeepsCommandsItLeavesOut() {
        val s = ChatStore()
        s.show("a")
        val commands = listOf(CommandInfo("c"))
        s.handle(ServerMessage.Init("a", listOf(ev("1")), 0, SessionInfo(id = "a", commands = commands)))
        s.handle(parseMessage("""{"type":"session","session":{"id":"a","running":true}}"""))
        assertEquals(true, s.state.value.session?.running)
        assertEquals(commands, s.state.value.session?.commands)
        s.handle(parseMessage("""{"type":"session","session":{"id":"a","commands":[]}}"""))
        assertEquals(emptyList<CommandInfo>(), s.state.value.session?.commands)
    }

    @Test
    fun earlierRowsGoInFrontWithoutDuplicates() {
        val s = ChatStore()
        s.show("a")
        s.handle(ServerMessage.Init("a", listOf(ev("3"), ev("4")), 5))
        s.prepend("a", "3", listOf(ev("1"), ev("2"), ev("3")), 2)
        assertEquals(listOf("1", "2", "3", "4"), s.state.value.events.map { it.id })
        assertEquals(2, s.state.value.earlier)
        s.prepend("zzz", "1", listOf(ev("0")), 0)
        assertEquals(4, s.state.value.events.size)
    }

    @Test
    fun earlierRowsAreDroppedAfterAnInitMovedTheFirstRow() {
        val s = ChatStore()
        s.show("a")
        s.handle(ServerMessage.Init("a", listOf(ev("3"), ev("4")), 5))
        s.handle(ServerMessage.Init("a", listOf(ev("5"), ev("6")), 7))
        s.prepend("a", "3", listOf(ev("1"), ev("2")), 4)
        assertEquals(listOf("5", "6"), s.state.value.events.map { it.id })
    }

    @Test
    fun eventOlderThanTheLoadedPageIsIgnored() {
        val s = ChatStore()
        s.show("a")
        s.handle(ServerMessage.Init("a", listOf(ev("5").copy(at = 50), ev("6").copy(at = 60)), 4))
        s.handle(ServerMessage.Event(ev("2").copy(at = 20)))
        assertEquals(listOf("5", "6"), s.state.value.events.map { it.id })
        s.handle(ServerMessage.Event(ev("7").copy(at = 70)))
        assertEquals(listOf("5", "6", "7"), s.state.value.events.map { it.id })
    }

    private fun ids(of: JsonObject, key: String) = of.getValue(key).jsonArray.map { it.jsonPrimitive.content }

    private fun ChatStore.open(chat: String, of: List<String>) {
        show(chat)
        handle(ServerMessage.Init(chat, of.map { ChatEvent(it, "user") }, 0))
    }

    private fun ChatStore.step(step: JsonObject) = when {
        "send" in step -> send("a", ChatEvent(step.s("send"), "user", text = "hi"))
        "taken" in step -> sent(step.s("taken"))
        "failed" in step -> unsend(step.s("failed"))
        "init" in step -> open(step.s("chat").ifEmpty { "a" }, ids(step, "init"))
        "unsent" in step ->
            handle(ServerMessage.Event(ChatEvent(step.s("event"), "system", unsent = step.s("unsent"))))
        else -> handle(ServerMessage.Event(ChatEvent(step.s("event"), "user")))
    }

    @Test
    fun sentMessageCases() {
        for (c in Json.parseToJsonElement(File("../../shared/fixtures/sent-message.json").readText()).jsonArray) {
            val case = c.jsonObject
            var now = 0L
            val s = ChatStore(now = { now })
            s.open("a", ids(case, "start"))
            for (step in case.getValue("steps").jsonArray.map { it.jsonObject }) {
                now = step["now"]?.jsonPrimitive?.long ?: 0
                s.step(step)
            }
            val shown = s.state.value.events.map { (if (it.sending) "~" else "") + it.id }
            assertEquals(case.s("name"), ids(case, "want"), shown)
        }
    }

    @Test
    fun concurrentHandleAndSendKeepBothChanges() {
        val s = ChatStore()
        s.show("a")
        s.handle(init("a", ev("0")))
        val n = 500
        val streamed = Thread { for (i in 1..n) s.handle(ServerMessage.Event(ev("s$i"))) }
        val local = Thread { for (i in 1..n) s.send("a", ev("l$i")) }
        streamed.start()
        local.start()
        streamed.join()
        local.join()
        assertEquals(2 * n + 1, s.state.value.events.size)
    }
}
