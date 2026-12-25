package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.chat.ChatStore
import no.pradhan.agentview.nativeapp.chat.RecentChats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FakeKv : KeyValue {
    val map = HashMap<String, String>()
    override fun get(key: String) = map[key]
    override fun put(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
}

class OfflineTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun q(id: String, chat: String = "c1") = Queued(id, chat, "text $id")

    @Test fun streamLinkIgnoresTheLoopARestartReplaced() {
        val seen = mutableListOf<Boolean>()
        val link = StreamLink { seen += it }
        val first = link.next()
        link.report(first, true)
        val second = link.next()
        link.report(second, true)
        link.report(first, false)
        assertEquals(listOf(true, true), seen)
        link.stop()
        link.report(second, false)
        assertEquals(listOf(true, true, false), seen)
    }

    @Test fun unreadableStoredListsAreKeptAsideBeforeTheFirstWrite() {
        val kv = FakeKv()
        kv.map["outbox"] = "[{\"old\":1}]"
        kv.map["drafts"] = "not json"
        Outbox(kv).add(q("a"))
        Drafts(kv).set("c1", "hi")
        assertEquals("[{\"old\":1}]", kv.map["outbox.bad"])
        assertEquals("not json", kv.map["drafts.bad"])
    }

    private fun ev(id: String, text: String = "") = ChatEvent(id, "assistant", text = text)

    @Test
    fun draftsSurviveARestartAndClearOnEmpty() {
        val kv = FakeKv()
        Drafts(kv).set("a", "hello")
        assertEquals("hello", Drafts(kv).get("a"))
        Drafts(kv).set("a", "")
        assertEquals("", Drafts(kv).get("a"))
    }

    @Test
    fun draftsKeepTheNewestThirty() {
        val d = Drafts(FakeKv())
        for (i in 1..35) d.set("c$i", "t$i")
        assertEquals("", d.get("c5"))
        assertEquals("t35", d.get("c35"))
    }

    @Test
    fun outboxSurvivesARestart() {
        val kv = FakeKv()
        Outbox(kv).add(q("1"))
        assertEquals(listOf("1"), Outbox(kv).items.value.map { it.id })
    }

    @Test
    fun flushSendsInOrderAndEmpties() = runBlocking {
        val o = Outbox(FakeKv())
        o.add(q("1"))
        o.add(q("2", "c2"))
        o.add(q("3"))
        val sent = ArrayList<String>()
        o.flush({ "" }) {
            sent += it.id
            null
        }
        assertEquals(listOf("1", "2", "3"), sent)
        assertTrue(o.items.value.isEmpty())
    }

    @Test
    fun failureKeepsTheFailedAndLaterOnes() = runBlocking {
        val kv = FakeKv()
        val o = Outbox(kv)
        o.add(q("1"))
        o.add(q("2"))
        o.add(q("3"))
        assertEquals(listOf("boom"), o.flush({ "" }) { if (it.id == "2") SendFailure("boom") else null })
        assertEquals(listOf("2", "3"), Outbox(kv).items.value.map { it.id })
        val sent = ArrayList<String>()
        o.flush({ "" }) {
            sent += it.id
            null
        }
        assertEquals(listOf("2", "3"), sent)
    }

    @Test
    fun refusedPromptIsDroppedAndLaterOnesStillGo() = runBlocking {
        val kv = FakeKv()
        val o = Outbox(kv)
        o.add(q("1"))
        o.add(q("2", "c2"))
        o.add(q("3"))
        val sent = ArrayList<String>()
        val errs = o.flush({ "" }) {
            if (it.id == "1") {
                SendFailure("Chat not found", refused = true)
            } else {
                sent += it.id
                null
            }
        }
        assertEquals(listOf("Not sent: Chat not found"), errs)
        assertEquals(listOf("2", "3"), sent)
        assertTrue(Outbox(kv).items.value.isEmpty())
    }

    @Test
    fun flushStopsWhenAnotherMacIsPicked() = runBlocking {
        val o = Outbox(FakeKv())
        listOf("a", "b", "a").forEachIndexed { i, mac -> o.add(q("$i").copy(mac = mac)) }
        var mac = "a"
        val sent = ArrayList<String>()
        o.flush({ mac }) {
            sent += it.id
            mac = "b"
            null
        }
        assertEquals(listOf("0"), sent)
        assertEquals(listOf("1", "2"), o.items.value.map { it.id })
    }

    @Test
    fun aMessageAnOlderBuildKeptGetsTheMacInUse() {
        val kv = FakeKv()
        Outbox(kv).add(q("1"))
        assertEquals(listOf("a"), Outbox(kv, "a").items.value.map { it.mac })
        assertEquals(listOf("a"), Outbox(kv, "b").items.value.map { it.mac })
    }

    @Test
    fun outboxRefusesPastTheCap() {
        val o = Outbox(FakeKv())
        repeat(MAX_OUTBOX) { assertTrue(o.add(q("$it"))) }
        assertTrue(!o.add(q("x")))
    }

    @Test
    fun diskKeepsTheEightNewestChats() {
        val d = TranscriptDisk(tmp.newFolder("t"))
        for (i in 1..10) d.save("c$i", "T$i", RecentChats.Entry(listOf(ev("e$i")), 0))
        assertNull(d.load("c2"))
        assertEquals("T10", d.load("c10")?.title)
        assertEquals("e3", d.load("c3")?.events?.first()?.id)
    }

    @Test
    fun diskKeepsTheLastCopyWhenAWriteStopsPartway() {
        var cut = false
        val d = TranscriptDisk(tmp.newFolder("t"), write = { f, text ->
            if (cut) {
                f.writeText(text.take(text.length / 2))
                error("killed")
            }
            f.writeText(text)
        })
        d.save("a", "A", RecentChats.Entry(listOf(ev("e1")), 0))
        cut = true
        runCatching { d.save("a", "A", RecentChats.Entry(listOf(ev("e1"), ev("e2")), 0)) }
        assertEquals(listOf("e1"), d.load("a")?.events?.map { it.id })
    }

    @Test
    fun diskCapsSizePerChatKeepingNewestRows() {
        val d = TranscriptDisk(tmp.newFolder("t"), maxBytes = 5000)
        d.save("a", "A", RecentChats.Entry((1..100).map { ev("e$it", "x".repeat(100)) }, 2))
        val got = d.load("a")!!
        assertEquals("e100", got.events.last().id)
        assertTrue(got.events.size < 100)
        assertEquals(2 + 100 - got.events.size, got.earlier)
    }

    @Test
    fun storeRestoresFromDiskAndPersistsOnLeaving() {
        val saved = HashMap<String, RecentChats.Entry>()
        val store = ChatStore(persist = { id, e -> saved[id] = e }, restore = { saved[it] })
        store.show("a")
        store.handle(ServerMessage.Init("a", listOf(ev("1")), 0))
        store.show("b")
        assertNotNull(saved["a"])
        val fresh = ChatStore(persist = { _, _ -> }, restore = { saved[it] })
        fresh.show("a")
        assertEquals(emptyList<ChatEvent>(), fresh.state.value.events)
        runBlocking { fresh.fill("a") }
        assertEquals(listOf("1"), fresh.state.value.events.map { it.id })
        assertTrue(!fresh.state.value.settled)
    }
}

class TranscriptListTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test
    fun titlesListNewestFirstAndKeepTheLimit() {
        val d = TranscriptDisk(tmp.newFolder("t"))
        val e = RecentChats.Entry(listOf(ChatEvent("e", "assistant", text = "x")), 0)
        val t = ChatTitles(FakeKv(), keep = 2)
        t.set("a", "First")
        t.set("b", "Second")
        t.set("c", "Third")
        t.set("b", "Second")
        assertEquals(listOf("b" to "Second", "c" to "Third"), t.list())
        assertEquals("", t.get("a"))
        assertTrue(d.save("a", "First", e))
    }
}
