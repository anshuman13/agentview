package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.FakeRemote
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.item
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.meeting
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.Writes
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

private const val PEOPLE = """["Ada Lovelace","Alan Turing"]"""
private const val PROOF = "https://mail.example.com/1"

class MeetingCardsTest {
    private lateinit var zone: ZoneId

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private fun review(id: String, start: Long, vararg f: Pair<String, Any?>) =
        meeting(id, "Rollout review", start, start + HOUR_MS, "people" to PEOPLE, *f)

    private val soon = review("cal:soon", now + 15 * MINUTE_MS)
    private val last = review(
        "cal:last",
        now - 7 * DAY_MS,
        "summary" to "We moved the training.",
        "decisions" to """["training moved to 8 January","badges are blue"]"""
    )
    private val over = review(
        "cal:over",
        now - 2 * HOUR_MS,
        "transcript" to "done",
        "summary" to "We picked a date.",
        "decisions" to """["Start on 18 January"]"""
    )
    private val numbers = HomeFixture.ask("numbers", "The shop numbers", "Alan Turing · DM", 30)

    private fun action(id: String, title: String, vararg f: Pair<String, Any?>) =
        item(id, title, "status" to "suggested", "source" to "action", "meeting_id" to over.id, *f)

    private val book = action("book", "Book the training room", "at" to at("09:00", 23))
    private val tell = action("tell", "Tell the shops the date")

    private fun front(items: List<Row>, meetings: List<Row>, said: Set<String> = emptySet(), profile: String? = null) =
        frontOf(CardRows(emptyList(), items, meetings), profile, now, said = said)

    private fun before(items: List<Row>, meetings: List<Row>) =
        (front(items, meetings) as Card.Meeting).before.map { it.text }

    private fun after(vararg items: Row, m: Row = over) = front(items.toList(), listOf(m)) as? Card.After
    private fun labels(card: Card) = buttonsOf(card, false).map { it.label }

    @Test fun theMeetingCardHasTheLastDecisionAndWhatYouOwe() {
        val decided = "Last time: training moved to 8 January"
        val owed = "You still owe Alan: The shop numbers"
        assertEquals(listOf(decided, owed), before(listOf(numbers), listOf(soon, last)))
        assertEquals(listOf(decided), before(emptyList(), listOf(soon, last)))
        assertEquals(listOf(owed), before(listOf(numbers), listOf(soon)))
        val elsewhere = HomeFixture.ask("other", "The invoice", "Grace Hopper · DM", 30)
        val silent = last.copy(f = last.f - "decisions")
        assertEquals(emptyList<String>(), before(listOf(elsewhere), listOf(soon, silent)))
    }

    @Test fun nothingIsSaidWhileTheMeetingIsOn() {
        val times = mapOf("starts_at" to toJson(now - MINUTE_MS), "ends_at" to toJson(now + HOUR_MS))
        val on = over.copy(f = over.f + times)
        assertNull(front(emptyList(), listOf(on)))
        assertNull(front(emptyList(), listOf(on, last)))
    }

    @Test fun aMeetingIsSaidWhenItsSummaryIsReady() {
        val card = after(book, tell)!!
        assertEquals("Rollout review is done. You decided: Start on 18 January.", sentenceOf(card, now) { null })
        assertEquals(CardWords("2 actions for you", "From the meeting notes"), cardWords(card, now, false) { null })
        assertEquals(listOf("Choose", "Add both"), labels(card))
        assertEquals(listOf("Tomorrow 09:00", "No date"), card.actions.map { actionStep(it, now).line })
        assertNull(after(book, m = over.copy(f = over.f - "summary")))
        assertNull(after(m = over.copy(f = over.f - "decisions")))
        assertNull(after(m = over.copy(times = mapOf("summary" to now - DAY_MS))))
        assertNull(front(listOf(book), listOf(over), profile = PERSONAL))
    }

    @Test fun theButtonsFollowHowManyThereAreToAdd() {
        val taken = action("taken", "Order badges", "status" to "open")
        assertEquals(listOf("Choose", "Add all"), labels(after(book, tell, action("third", "Call Ada"))!!))
        assertEquals(listOf("Not mine", "Add"), labels(after(book, taken)!!))
        assertEquals("2 actions for you", cardWords(after(book, taken)!!, now, false) { null }?.title)
        assertEquals("Already in your tasks", actionStep(taken, now).line)
        assertEquals(listOf("OK"), labels(after()!!))
        assertEquals(listOf(Press.Cancel, Press.AddNone), afterButtons(2, emptySet()))
        assertEquals(listOf(Press.Cancel, Press.Add), afterButtons(2, setOf(book.key)))
        // Someone else's action is not for you.
        assertEquals(emptyList<Row>(), after(action("hers", "Call the shops", "assignee" to "Ada"))!!.actions)
    }

    @Test fun theActionsOnTheCardAreNoCardsOfTheirOwn() {
        val all = front(listOf(book, tell, HomeFixture.badges), listOf(over))
        assertEquals("after:${over.key}", all?.key)
        assertEquals("task:work:badges", front(listOf(HomeFixture.badges), listOf(over), setOf(over.key))?.key)
    }

    private inner class Desk(scope: CoroutineScope, vararg rows: Row) {
        val snacks = mutableListOf<Pair<String, (() -> Unit)?>>()
        val store = CodexStore(scope, { _, _ -> "{}" }, { "{}" }, { true }, {}, { now }, EmptyCoroutineContext)
        val kv = FakeKv()
        val log = CardLog(kv)
        private val opens = object : CardOpens {
            override fun open(to: Opens) = Unit
            override fun chat(id: String) = Unit
            override fun page(route: String) = Unit
            override fun retry() = Unit
        }
        private val say = { text: String, undo: (() -> Unit)? -> snacks += text to undo }
        val does = CardDoes(
            log,
            opens,
            TaskActions(store, say, { now }),
            ReplyOps(FakeRemote(), Writes(scope, { false }, {}), store, { _, _ -> }),
            { _, _ -> },
            { _, _ -> },
            { now }
        )
        val cards = RowCardDoes(ThreadOps(store) { now }, say, {}, {})

        init {
            rows.forEach(store::add)
        }

        val items get() = store.state.value.items
        fun card() = front(items, listOf(over), log.said)
        fun status(r: Row) = items.single { it.key == r.key }.status
    }

    private fun desk(scope: TestScope, vararg rows: Row) = Desk(scope, *rows)

    @Test fun addBothAddsThemOnceAndUndoBringsTheCardBack() = runTest {
        val d = desk(this, book, tell)
        d.does.press(Press.AddBoth, d.card()!!)
        assertEquals(listOf("open", "open"), listOf(book, tell).map(d::status))
        assertNull(d.card())
        val added = CardLog(d.kv).added!!
        assertEquals(added, addedShown(added, null, now))
        assertNull(addedShown(added, null, now + DAY_MS))
        assertNull(addedShown(added, Message(newQuestion("Hi", WORK, now + 1)), now + 1))
        assertEquals(setOf(over.key), CardLog(d.kv).said)

        d.does.undoAdded(added, undoable(added, d.items))
        assertEquals(listOf("suggested", "suggested"), listOf(book, tell).map(d::status))
        assertNull(CardLog(d.kv).added)
        assertEquals("after:${over.key}", d.card()?.key)
    }

    @Test fun undoLeavesATaskYouDidSince() = runTest {
        val d = desk(this, book, tell)
        d.does.press(Press.AddBoth, d.card()!!)
        d.store.update(book, mapOf("status" to "done"))
        val added = d.log.added!!
        assertEquals(listOf(tell.key), undoable(added, d.items).map { it.key })
        d.does.undoAdded(added, undoable(added, d.items))
        assertEquals(listOf("done", "suggested"), listOf(book, tell).map(d::status))
    }

    @Test fun chooseAddsOnlyWhatWasTicked() = runTest {
        val d = desk(this, book, tell)
        d.does.press(Press.Add, d.card()!!, picked = setOf(tell.key))
        assertEquals(listOf("suggested", "open"), listOf(book, tell).map(d::status))
        assertEquals(listOf(tell.key), d.log.added?.tasks)
        // The other one is a task to confirm again.
        assertEquals("task:${book.key}", d.card()?.key)

        val none = desk(this, book, tell)
        none.does.press(Press.AddNone, none.card()!!, picked = emptySet())
        assertEquals(listOf("suggested", "suggested"), listOf(book, tell).map(none::status))
        assertNull(none.log.added)
        assertEquals("task:${book.key}", none.card()?.key)
    }

    @Test fun oneActionCanBeRefused() = runTest {
        val d = desk(this, book)
        d.does.press(Press.NotMine, d.card()!!)
        assertEquals("dismissed", d.status(book))
        assertNull(d.card())
    }

    private val receipts = item(
        "receipts",
        "Send the travel receipts",
        "tags" to "maybe-done",
        "text" to "Maybe done: You sent a mail with 3 receipts on Monday $PROOF"
    )

    @Test fun aTaskItIsUnsureAboutIsItsOwnCard() = runTest {
        val card = front(listOf(receipts), emptyList())!!
        assertEquals(Card.Unsure(receipts), card)
        assertEquals("You sent a mail with 3 receipts on Monday.", sentenceOf(card, now) { null })
        assertEquals(
            CardWords("Is this done?", "Your task Send the travel receipts"),
            cardWords(card, now, false) { null }
        )
        assertEquals(listOf("Not done", "Done"), labels(card))

        val kept = desk(this, receipts)
        kept.does.press(Press.NotDone, card)
        assertEquals("open", kept.status(receipts))
        assertNull(kept.card().takeIf { it is Card.Unsure })
        val done = desk(this, receipts)
        done.does.press(Press.Done, card)
        assertEquals("done", done.status(receipts))
        assertNull(done.card().takeIf { it is Card.Unsure })
    }

    @Test fun anUnsureAskIsOneCardInItsOwnPlace() {
        val ask = HomeFixture.rollout.copy(f = HomeFixture.rollout.f + receipts.f.filterKeys { it == "tags" })
        val items = listOf(receipts, ask, HomeFixture.badges)
        val front = front(items, emptyList())
        assertEquals(Card.Unsure(ask), front)
        // A reply that is being written stays.
        val writing = frontOf(CardRows(emptyList(), items, emptyList()), null, now, writing = "task:${ask.key}")
        assertNotNull(writing as? Card.Waits)
    }
}
