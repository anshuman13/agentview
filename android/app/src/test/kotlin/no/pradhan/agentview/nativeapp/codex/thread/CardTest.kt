package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.FakeRemote
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyDesk
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.meeting
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.needOf
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.sessions.RowAsk
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

private const val MEET = "https://meet.example.com/review"

@OptIn(ExperimentalCoroutinesApi::class)
class CardTest {
    private lateinit var zone: ZoneId

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private val review =
        meeting("review", "Rollout review", now + 12 * MINUTE_MS, now + HOUR_MS, "calendar_url" to MEET)
    private val checkout = HomeFixture.login.copy(id = "checkout", title = "Gift card checkout", request = null)
    private val titles = { key: String -> "Weekly sync".takeIf { key == "work:sync" } }
    private val badges = HomeFixture.item(
        "badges",
        "Order badges for the new shops",
        "status" to "suggested",
        "meeting_id" to "sync"
    )

    private fun chat(c: LiveChat): Card = Card.Waits(Need.Chat(c))
    private fun task(r: Row): Card = Card.Waits(needOf(r))
    private fun said(card: Card) = sentenceOf(card, now, titles)
    private fun labels(card: Card, readOnly: Boolean = false, editing: Boolean = false) =
        buttonsOf(card, readOnly, editing).map { it.label }

    private fun front(
        items: List<Row> = emptyList(),
        meetings: List<Row> = emptyList(),
        chats: List<LiveChat> = emptyList(),
        profile: String? = null,
        joined: Set<String> = emptySet(),
        writing: String? = null
    ) = frontOf(CardRows(chats, items, meetings), profile, now, joined, writing)

    @Test fun aMeetingSaysWhenItStartsAndHasJoinOnlyWithALink() {
        assertEquals("Rollout review starts in 12 minutes.", said(Card.Meeting(review)))
        val soon = review.copy(f = meeting("review", "Rollout review", now + 1, now + HOUR_MS).f)
        assertEquals("Rollout review starts in 1 minute.", said(Card.Meeting(soon)))
        val late = meeting("r", "Rollout review", now - 3 * MINUTE_MS, now + HOUR_MS)
        assertEquals("Rollout review started 3 minutes ago.", said(Card.Meeting(late)))
        assertEquals("Rollout review starts now.", said(Card.Meeting(meeting("r", "Rollout review", now, now + 1))))
        assertEquals(listOf("Join"), labels(Card.Meeting(review)))
        assertEquals(emptyList<String>(), labels(Card.Meeting(soon)))
    }

    @Test fun aDraftedReplySaysTheQuestionAndCanBeSent() {
        val card = task(HomeFixture.rollout)
        assertEquals("Ada asked: Can the rollout start on a Monday? I drafted a reply.", said(card))
        assertEquals(listOf("Later", "Edit", "Send"), labels(card))
        assertEquals(listOf("Cancel", "Send"), labels(card, editing = true))
        assertEquals(CardWords("Reply to Ada", "Slack · #rollout · 2h ago"), cardWords(card, now, false, titles))
    }

    @Test fun aReplyYouMustDecideIsNotTheFilledButton() {
        val card = task(HomeFixture.ask("n", "Can we wait?", "Ada · DM", 1, "draft" to "On it", "tags" to "needs-you"))
        assertEquals("Ada asked: Can we wait? I drafted a reply, but you decide.", said(card))
        assertEquals(listOf("Later", "Send", "Edit"), labels(card))
    }

    @Test fun anAskWithoutADraftCanBeAnswered() {
        val card = task(HomeFixture.room)
        assertEquals("Barbara asked: Book a room for the design review.", said(card))
        assertEquals(listOf("Later", "Write a reply"), labels(card))
        val nowhere = HomeFixture.item("n", "Call me", "source" to "slack", "people" to "Ada · DM")
        assertEquals(listOf("Later", "Open task"), labels(task(nowhere)))
    }

    @Test fun aChatHasItsAnswersOrOpenChat() {
        assertEquals("Fix the login bug waits for you.", said(chat(HomeFixture.login)))
        assertEquals("A chat waits for you.", said(chat(LiveChat("c", pending = 1))))
        assertEquals(listOf("Open chat"), labels(chat(checkout)))
        assertEquals(listOf("Open chat"), labels(chat(HomeFixture.login), readOnly = true))
        assertEquals(listOf("Deny", "Allow"), labels(chat(permission)))
    }

    @Test fun aTaskToConfirmSaysWhereItWasFound() {
        assertEquals("I found a task in Weekly sync.", said(task(badges)))
        assertEquals("I found a task.", said(task(HomeFixture.badges)))
        assertEquals(listOf("Not mine", "Later", "Add"), labels(task(badges)))
    }

    @Test fun theLastButtonIsTheOneFilled() {
        for (n in 1..3) {
            val filled = (0 until n).filter { variantOf(it, n) == ButtonVariant.Filled }
            assertEquals(listOf(n - 1), filled)
        }
    }

    @Test fun theMeetingComesFirstThenWhatNeedsYou() {
        val items = listOf(HomeFixture.badges, HomeFixture.room, HomeFixture.rollout)
        val all = front(items, listOf(review), listOf(HomeFixture.login))
        assertEquals("meeting:work:review", all.card?.key)
        assertEquals("4 more need you", moreLine(all.more))
        // Join was tapped, so the next card takes its place.
        val after = front(items, listOf(review), listOf(HomeFixture.login), joined = setOf(review.key))
        assertEquals("chat:login", after.card?.key)
        assertEquals("task:work:rollout", front(items).card?.key)
        assertEquals("task:work:room", front(items - HomeFixture.rollout).card?.key)
        assertEquals("1 more needs you", moreLine(front(items - HomeFixture.rollout).more))
        assertNull(moreLine(front(listOf(HomeFixture.badges)).more))
    }

    @Test fun aMeetingWithALinkKeepsItsCardForTenMinutes() {
        fun card(late: Long, link: String? = MEET, joined: Set<String> = emptySet()) = front(
            meetings = listOf(meeting("m", "a", now - late, now + HOUR_MS, "calendar_url" to link)),
            joined = joined
        ).card
        assertTrue(card(0) != null)
        assertTrue(card(10 * MINUTE_MS) != null)
        assertNull(card(11 * MINUTE_MS))
        assertNull(card(MINUTE_MS, link = null))
        assertNull(card(MINUTE_MS, joined = setOf("work:m")))
    }

    @Test fun aTitleThatNamesThePersonSaysItOnce() {
        fun asked(title: String, people: String = "Ada · DM") = said(task(HomeFixture.ask("n", title, people, 1)))
        assertEquals("Ada asked: The login fails.", asked("Reply to Ada, the login fails"))
        assertEquals("Ada asked about the login.", asked("Reply to Ada Lovelace about the login"))
        assertEquals("Ada asked: Reply to Kim, the login fails.", asked("Reply to Kim, the login fails"))
        assertEquals("Ada waits for a reply.", asked("Reply to Ada Lovelace, Kim", "Ada Lovelace, Kim · DM"))
    }

    @Test fun aMeetingIsTheCardInTheThirtyMinutesBeforeIt() {
        fun card(start: Long, end: Long) = front(meetings = listOf(meeting("m", "a", start, end))).card
        assertTrue(card(now + 30 * MINUTE_MS, now + HOUR_MS) != null)
        assertNull(card(now + 31 * MINUTE_MS, now + HOUR_MS))
        assertTrue(card(now + 1, now + HOUR_MS) != null)
        assertNull(card(now, now + HOUR_MS))
        assertNull(card(now - HOUR_MS, now + 1))
        assertNull(card(now - HOUR_MS, now))
        assertNull(card(at("00:00"), at("00:00", 23)))
        assertNull(front(meetings = listOf(review), profile = PERSONAL).card)
    }

    @Test fun aReplyBeingWrittenKeepsItsPlace() {
        val items = listOf(HomeFixture.rollout)
        val kept = front(items, chats = listOf(HomeFixture.login), writing = "task:work:rollout")
        assertEquals("task:work:rollout", kept.card?.key)
        assertEquals(1, kept.more)
        assertEquals("chat:login", front(chats = listOf(HomeFixture.login), writing = "task:work:rollout").card?.key)
    }

    @Test fun nothingLeftSaysWhenTheNextMeetingIs() {
        fun line(start: Long?): String {
            val next = start?.let { meeting("m", "a", it, it + HOUR_MS) }
            return quietLine(front(meetings = listOfNotNull(next)).next, now)
        }
        assertEquals("Nothing needs you now.", line(null))
        assertEquals("Nothing needs you now. Your next meeting is tomorrow at 09:00.", line(at("09:00", 23)))
        assertEquals("Nothing needs you now. Your next meeting is today at 18:00.", line(at("18:00")))
        assertEquals("Nothing needs you now. Your next meeting is on Mon, 28 Dec at 09:00.", line(at("09:00", 28)))
    }

    @Test fun aCardKeepsTheTimeItFirstCameUpUntilItIsPutOff() {
        val kv = FakeKv()
        val log = CardLog(kv)
        assertEquals(1L, log.firstSeen("a", 1))
        assertEquals(2L, log.firstSeen(QUIET, 2))
        assertEquals(1L, CardLog(kv).firstSeen("a", 9))
        log.firstSeen("b", 3)
        assertEquals(4L, log.firstSeen(QUIET, 4))
        log.forget("a")
        assertEquals(5L, log.firstSeen("a", 5))
        log.join("m", now)
        assertEquals(setOf("m"), CardLog(kv).joined)
        assertEquals("13:52", cardWhen(at("13:52"), at("09:00"), now))
        assertEquals("Today 13:52", cardWhen(at("13:52"), at("09:00", 21), now))
        assertEquals("Today 13:52", cardWhen(at("13:52"), null, now))
    }

    private val permission = HomeFixture.login.copy(
        request = Json.parseToJsonElement(
            """{"kind":"permission","id":"p1","toolName":"Bash","title":"Run the tests?",""" +
                """"input":{"command":"bun test"}}"""
        ).jsonObject
    )

    private inner class Desk(scope: TestScope) {
        val remote = FakeRemote()
        val seen = mutableListOf<String>()
        val store = CodexStore(scope, { _, _ -> "{}" }, { "{}" }, { true }, {}, { now }, EmptyCoroutineContext)
        val log = CardLog(FakeKv())
        private val opens = object : CardOpens {
            override fun open(to: Opens) { seen += "open" }
            override fun chat(id: String) { seen += "chat:$id" }
            override fun goThrough() { seen += "go" }
            override fun status() { seen += "status" }
        }
        val does = CardDoes(
            log,
            opens,
            TaskActions(store, { _, _ -> }, { now }),
            ReplyOps(remote, Writes(scope, { false }, {}), store, { _, _ -> }),
            { ask: RowAsk, allow -> seen += "${ask.id}:$allow" },
            { now }
        )

        private val waits = ReplyDesk(SendWait(scope), DraftChange(scope, store, { true }, { _, _, _ -> "{}" }))

        fun reply(r: Row) =
            ReplyEdit(HeldField(store, Unsaved(FakeKv()), r, "draft"), mutableStateOf(false), waits, r.key)
        fun row(r: Row) = store.state.value.items.single { it.id == r.id }
    }

    @Test fun onlySendPostsAReply() = runTest {
        val rows = listOf(HomeFixture.rollout, HomeFixture.room, HomeFixture.badges)
        val cards = rows.map(::task) + listOf(Card.Meeting(review), chat(permission), chat(checkout))
        for (press in Press.entries - Press.Send) {
            val d = Desk(this)
            rows.forEach { d.store.add(it) }
            cards.forEach { card ->
                d.does.openCard(card)
                d.does.press(press, card, ((card as? Card.Waits)?.need as? Need.Ask)?.let { d.reply(it.row) })
            }
            d.does.opens.goThrough()
            advanceUntilIdle()
            assertEquals(press.name, emptyList<String>(), d.remote.calls)
        }
        val d = Desk(this)
        d.store.add(HomeFixture.rollout)
        val reply = d.reply(HomeFixture.rollout)
        d.does.press(Press.Send, task(HomeFixture.rollout), reply)
        // A second tap while it is sent does nothing.
        d.does.press(Press.Send, task(HomeFixture.rollout), reply)
        advanceUntilIdle()
        assertEquals(listOf("send:rollout:false:${HomeFixture.rollout.draft}"), d.remote.calls)
    }

    @Test fun anEditedReplyGoesOutAsItWasTyped() = runTest {
        val d = Desk(this)
        d.store.add(HomeFixture.rollout)
        val card = task(HomeFixture.rollout)
        val reply = d.reply(HomeFixture.rollout)
        d.does.press(Press.Edit, card, reply)
        assertTrue(reply.editing)
        reply.field.type("Yes, Monday 18 January")
        d.does.press(Press.Send, card, reply)
        advanceUntilIdle()
        assertEquals(listOf("send:rollout:true:Yes, Monday 18 January"), d.remote.calls)
    }

    @Test fun laterPutsTheItemOffAndTheNextCardComes() = runTest {
        val d = Desk(this)
        val rows = listOf(HomeFixture.rollout, HomeFixture.badges)
        rows.forEach { d.store.add(it) }
        d.log.firstSeen("task:work:rollout", 1)
        d.does.press(Press.Later, task(HomeFixture.rollout))
        // An ask gets the next morning as its day, and one to confirm stays away until then.
        assertEquals(at("09:00", 23), d.row(HomeFixture.rollout).at)
        assertEquals(now, d.log.firstSeen("task:work:rollout", now))
        assertEquals("task:work:badges", front(d.store.state.value.items).card?.key)
        d.does.press(Press.Later, task(HomeFixture.badges))
        assertEquals(at("09:00", 23), d.row(HomeFixture.badges).snoozedUntil)
        assertEquals("suggested", d.row(HomeFixture.badges).status)
        assertNull(front(d.store.state.value.items).card)
    }

    @Test fun theOtherButtonsDoWhatTheySay() = runTest {
        val d = Desk(this)
        d.store.add(HomeFixture.badges)
        d.does.press(Press.Add, task(HomeFixture.badges))
        assertEquals("open", d.row(HomeFixture.badges).status)
        d.does.press(Press.NotMine, task(HomeFixture.badges))
        assertEquals("dismissed", d.row(HomeFixture.badges).status)
        d.does.press(Press.Allow, chat(permission))
        d.does.press(Press.Deny, chat(permission))
        d.does.press(Press.OpenChat, chat(checkout))
        d.does.press(Press.Join, Card.Meeting(review))
        assertEquals(listOf("p1:true", "p1:false", "chat:checkout", "open"), d.seen)
        assertEquals(setOf(review.key), d.log.joined)
        assertEquals(WORK, review.profile)
    }
}
