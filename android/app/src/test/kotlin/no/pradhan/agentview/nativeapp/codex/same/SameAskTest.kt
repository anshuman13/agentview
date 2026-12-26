package no.pradhan.agentview.nativeapp.codex.same

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.FakeRemote
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.thread.Card
import no.pradhan.agentview.nativeapp.codex.thread.CardRows
import no.pradhan.agentview.nativeapp.codex.thread.LastDone
import no.pradhan.agentview.nativeapp.codex.thread.cardWords
import no.pradhan.agentview.nativeapp.codex.thread.doneShown
import no.pradhan.agentview.nativeapp.codex.thread.frontOf
import no.pradhan.agentview.nativeapp.codex.thread.sentenceOf
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.Writes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.coroutines.EmptyCoroutineContext

private const val REPLY = "They are shared."

@OptIn(ExperimentalCoroutinesApi::class)
class SameAskTest {
    private val now = HomeFixture.now

    // shared/fixtures/same-ask.json, which the desktop app runs too.
    @Test fun whoGetsOneReply() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/same-ask.json").readText()).jsonObject
        fun JsonObject.word(k: String) = getValue(k).jsonPrimitive.content
        fun JsonObject.keys(k: String) = getValue(k).jsonArray.map { it.jsonPrimitive.content }
        for (c in f.getValue("cases").jsonArray.map { it.jsonObject }) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }.map { r ->
                val row = HomeFixture.item(r.word("key"), "Ask", "same_ask" to r["same"]?.toString())
                Asker(r.word("key"), r.word("who"), sameOf(row))
            }
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { o ->
                listOf(o.word("key"), o.keys("send"), o.keys("more"), o.word("people"), o.word("count"))
            }
            val got = sameGroups(rows).map { g ->
                listOf(g.key, g.send.map { it.key }, g.more.map { it.key }, g.people, g.count)
            }
            assertEquals(c.word("name"), want, got)
        }
    }

    private fun ask(id: String, who: String, more: Int = 0) = HomeFixture.ask(
        id,
        "Who can open the design files?",
        "$who · #design",
        2,
        "same_ask" to """{"key":"k","name":"Design files","ask":"Who can open them?","reply":"$REPLY","more":$more}"""
    )

    private val three = listOf(ask("a", "Ada"), ask("b", "Alan"), ask("c", "Barbara"))
    private val grace = ask("d", "Grace", more = 1)

    private fun front(items: List<Row>) = frontOf(CardRows(emptyList(), items, emptyList()), null, now)

    @Test fun severalPeopleAreOneCardAndWhoAsksForMoreIsTheNext() {
        val card = front(three + grace) as Card.Same
        assertEquals(three.map { it.key }.toSet(), card.rows.send.map { it.key }.toSet())
        assertEquals("Four people ask the same.", sentenceOf(card, now) { null })
        assertEquals("Who can open them?", cardWords(card, now, false) { null }?.title)
        assertEquals("task:${grace.key}", front(listOf(grace))?.key)
    }

    private inner class Phone(test: TestScope, rows: List<Row>, val bad: MutableSet<String> = mutableSetOf()) {
        val app = CoroutineScope(test.coroutineContext + Job())
        val fake = FakeRemote()
        val remote = object : AssistantRemote by fake {
            override suspend fun sendReply(id: String, edited: Boolean, text: String?): String {
                val answer = fake.sendReply(id, edited, text)
                if (id in bad) throw ApiError("Slack did not take the reply")
                return answer
            }
        }
        val notices = mutableListOf<String>()
        val store = CodexStore(app, { _, _ -> "{}" }, { "{}" }, { true }, {}, { now }, EmptyCoroutineContext)
        val wait = SendWait(app, FakeKv()) { now }
        val desk = SameDesk(wait)
        val last = LastDone { now }
        private val writes = Writes(app, { false }, { notices += it })
        val same = SameSend(wait, ReplyOps(remote, writes, store, { t, _ -> notices += t }, last), store)
        fun row(r: Row) = store.state.value.items.single { it.id == r.id }

        init {
            rows.forEach { store.add(it) }
        }
    }

    private fun phone(rows: List<Row>, bad: Set<String> = emptySet(), block: suspend TestScope.(Phone) -> Unit) =
        runTest {
            val p = Phone(this, rows, bad.toMutableSet())
            block(p)
            p.app.cancel()
        }

    @Test fun undoSendsToNobodyAndPutsEverybodyBack() = phone(three) { p ->
        val group = SentTogether(sameRows(three, now).single(), three.drop(1), three.take(1))
        p.desk.add(group)
        p.same.send(group.rows, REPLY, group.out)
        assertEquals(ALONE, p.row(three[0]).sameAsk)
        assertEquals(three.drop(1).map { it.key }.toSet(), p.wait.leaving)
        advanceTimeBy(4_000)
        // Its page may be left meanwhile.
        val left = p.desk.waiting().single()
        assertTrue(goesLine(left, p.wait).endsWith("in 2 seconds"))
        p.same.undo(p.desk, left)
        assertNull(p.desk.of(group.group.key))
        advanceTimeBy(20_000)
        assertEquals(emptyList<String>(), p.fake.calls)
        assertEquals(three[0].sameAsk, p.row(three[0]).sameAsk)
        assertTrue(p.wait.leaving.isEmpty())
    }

    @Test fun whoIsLeftOutGetsNoReply() = phone(three) { p ->
        p.same.send(three.drop(1), REPLY, three.take(1))
        advanceTimeBy(6_000)
        runCurrent()
        assertEquals(listOf("send:b:true:$REPLY", "send:c:true:$REPLY"), p.fake.calls.sorted())
        // The page says who got it.
        assertEquals(emptyList<String>(), p.notices)
        assertNull(p.wait.sent)
    }

    @Test fun oneThatFailedStaysAndOnlyItIsSentAgain() = phone(three, setOf("b")) { p ->
        p.same.send(three, REPLY)
        advanceTimeBy(6_000)
        runCurrent()
        assertEquals("Not sent", sameState(p.wait.of(three[1].key)))
        assertEquals(listOf("Sent", "Sent"), listOf(three[0], three[2]).map { sameState(p.wait.of(it.key)) })
        assertEquals(REPLY, p.row(three[1]).draft)
        assertTrue(three[1].key !in p.wait.leaving)
        p.bad.clear()
        p.same.send(listOf(three[1]), REPLY)
        advanceTimeBy(6_000)
        runCurrent()
        assertEquals(listOf("a", "b", "b", "c"), p.fake.calls.map { it.split(":")[1] }.sorted())
        assertEquals("Sent", sameState(p.wait.of(three[1].key)))
    }

    @Test fun everybodyWithoutTheReplyIsNamedInOneLine() = phone(three, setOf("a", "c")) { p ->
        p.last.open = true
        p.same.send(three, REPLY)
        advanceTimeBy(6_000)
        runCurrent()
        // Also over the card of one of them.
        val shown = doneShown(p.last.line, null, front(listOf(three[0])), now)
        assertEquals("Ada and Barbara did not get the reply", shown?.text)
        assertEquals(emptyList<String>(), p.notices)
        p.last.open = false
        p.same.send(listOf(three[0], three[2]), REPLY)
        assertNull(p.last.line)
        advanceTimeBy(6_000)
        runCurrent()
        assertEquals(listOf("Ada and Barbara did not get the reply"), p.notices)
    }

    @Test fun aHundredPeopleEachGetOneReply() {
        val many = (1..100).map { ask("p$it", "Person$it") }
        phone(many) { p ->
            assertEquals("100", (front(many) as Card.Same).rows.group.count)
            p.same.send(many, REPLY)
            advanceTimeBy(6_000)
            runCurrent()
            assertEquals(many.map { "send:${it.id}:true:$REPLY" }.sorted(), p.fake.calls.sorted())
            assertTrue(many.all { p.wait.of(it.key) is Sending.Sent })
        }
    }

    @Test fun theLineSaysWhoseReplyStays() {
        assertNull(staysLine(emptyList()))
        assertEquals("Alan’s reply stays here until it is sent.", staysLine(listOf("Alan")))
        assertEquals("The replies to Ada and Alan stay here until they are sent.", staysLine(listOf("Ada", "Alan")))
    }
}
