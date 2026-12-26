package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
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
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.FullAccounts
import no.pradhan.agentview.nativeapp.codex.overview.FullWait
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.meeting
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.homeDayOf
import no.pradhan.agentview.nativeapp.codex.overview.needOf
import no.pradhan.agentview.nativeapp.codex.setup.SetupRow
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.sessions.RowAsk
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
        writing: String? = null,
        around: Around = Around()
    ) = frontOf(CardRows(chats, items, meetings), profile, now, joined, writing, around = around)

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
        val asks = "The shops ask for a date. Can the rollout start on a Monday, or do we wait for the training?"
        assertEquals("Ada asks. $asks", said(card))
        assertEquals(listOf("Later", "Edit", "Send"), labels(card))
        assertEquals(listOf("Cancel", "Send"), labels(card, editing = true))
        assertEquals(CardWords("Your reply", ""), cardWords(card, now, false, titles))
    }

    @Test fun aReplyYouMustDecideIsNotTheFilledButton() {
        val card = task(HomeFixture.ask("n", "Can we wait?", "Ada · DM", 1, "draft" to "On it", "tags" to "needs-you"))
        assertEquals("Ada asks. Can we wait?", said(card))
        assertEquals("Suggested reply, you decide", cardWords(card, now, false, titles)?.title)
        assertEquals(listOf("Later", "Send", "Edit"), labels(card))
    }

    @Test fun anAskWithoutADraftCanBeAnswered() {
        val card = task(HomeFixture.room)
        assertEquals("Barbara asks. Book a room for the design review.", said(card))
        assertEquals(listOf("Later", "Write a reply"), labels(card))
        val nowhere = HomeFixture.item("n", "Call me", "source" to "slack", "people" to "Ada · DM")
        assertEquals(listOf("Later", "Open task"), labels(task(nowhere)))
    }

    private val pick = checkout.copy(
        request = Json.parseToJsonElement(
            """{"kind":"question","id":"q1","questions":[{"question":"Should a gift card expire?",""" +
                """"header":"Expiry","multiSelect":false,"options":[{"label":"After 2 years"},{"label":"Never"}]}]}"""
        ).jsonObject
    )

    @Test fun aQuestionWithTwoShortAnswersIsAnsweredHere() = runTest {
        assertEquals("Gift card checkout has a question. Should a gift card expire?", said(chat(pick)))
        val card = chat(pick)
        assertEquals(listOf(Press.Other, Press.Later, Press.Pick), buttonsOf(card, readOnly = false))
        assertEquals(mapOf(Press.Pick to "After 2 years", Press.Other to "Never"), labelsOf(card))
        assertEquals(listOf("Later", "Open chat"), labels(card, readOnly = true))
        val d = Desk(this)
        d.does.press(Press.Pick, card)
        d.does.press(Press.Other, card)
        assertEquals(listOf("checkout:After 2 years", "checkout:Never"), d.seen)
    }

    private val calendar = SetupRow("scan:calendar:work", "expired", "The work calendar needs you to sign in")

    @Test fun whatIsInTheWaySaysWhatItMeans() {
        val synced = at("15:05")
        assertEquals("Studio does not answer. As it was at 15:05.", said(Card.Offline("Studio", synced)))
        assertEquals("Mordin could not sync. As it was at 15:05.", said(Card.Offline("Studio", synced, refused = true)))
        val full = FullAccounts(at("16:40"), 2, listOf(FullWait("New messages in Slack", since = synced)))
        assertEquals("Both accounts are full until 16:40. Slack, meetings and routines wait.", said(Card.Full(full)))
        assertEquals(
            "The work calendar needs you to sign in. Meetings are as they were at 15:05. " +
                "New ones are missing until then.",
            said(Card.Broken(calendar, synced))
        )
        val scan = SetupRow("scan:slack", "failing", "The Slack scan failed: no answer")
        assertEquals("The Slack scan failed. No answer.", said(Card.Broken(scan)))
        val around = Around(full = full, broken = listOf(Card.Broken(calendar)))
        val rows = listOf(HomeFixture.rollout)
        assertEquals("full", front(rows, around = around)?.key)
        val off = Around(Card.Offline("Studio", synced), full)
        assertEquals("offline", front(rows, listOf(review), around = off)?.key)
        // What you write stays.
        assertEquals("task:work:rollout", front(rows, writing = "task:work:rollout", around = off)?.key)
    }

    @Test fun aChatOrConnectionIsPutOffOnThisPhoneWithUndo() = runTest {
        val d = Desk(this)
        val card = Card.Broken(calendar)
        d.does.putOff(card, at("17:00"))
        assertEquals("The calendar comes back at 17:00", d.notes.single().first)
        fun top() = front(around = Around(broken = listOf(card), away = d.log.away))
        assertNull(top())
        d.notes.single().second!!()
        assertEquals(card, top())
        d.does.putOff(chat(checkout), at("08:00", 23))
        assertEquals("Gift card checkout comes back tomorrow at 08:00", d.notes.last().first)
        assertNull(front(chats = listOf(checkout), around = Around(away = d.log.away)))
    }

    @Test fun aChatHasItsAnswersOrOpenChat() {
        assertEquals("Fix the login bug waits for you.", said(chat(HomeFixture.login)))
        assertEquals("A chat waits for you.", said(chat(LiveChat("c", pending = 1))))
        assertEquals(listOf("Later", "Open chat"), labels(chat(checkout)))
        assertEquals(listOf("Later", "Open chat"), labels(chat(HomeFixture.login), readOnly = true))
        assertEquals(listOf("Deny", "Later", "Allow"), labels(chat(permission)))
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
            assertEquals(listOf(n - 1), (0 until n).filter { variantOf(Press.Send, it, n) == ButtonVariant.Filled })
        }
    }

    @Test fun theMeetingComesFirstThenWhatNeedsYou() {
        val items = listOf(HomeFixture.badges, HomeFixture.room, HomeFixture.rollout)
        val all = front(items, listOf(review), listOf(HomeFixture.login))
        assertEquals("meeting:work:review", all?.key)
        // Join was tapped, so the next card takes its place.
        val after = front(items, listOf(review), listOf(HomeFixture.login), joined = setOf(review.key))
        assertEquals("chat:login", after?.key)
        assertEquals("task:work:rollout", front(items)?.key)
        assertEquals("task:work:room", front(items - HomeFixture.rollout)?.key)
    }

    @Test fun aMeetingWithALinkKeepsItsCardForTenMinutes() {
        fun card(late: Long, link: String? = MEET, joined: Set<String> = emptySet()) = front(
            meetings = listOf(meeting("m", "a", now - late, now + HOUR_MS, "calendar_url" to link)),
            joined = joined
        )
        assertTrue(card(0) != null)
        assertTrue(card(10 * MINUTE_MS) != null)
        assertNull(card(11 * MINUTE_MS))
        assertNull(card(MINUTE_MS, link = null))
        // The one you joined stays, without Join.
        assertEquals(listOf("Open the meeting"), labels(card(MINUTE_MS, joined = setOf("work:m"))!!))
    }

    @Test fun aMeetingIsTheCardInTheThirtyMinutesBeforeIt() {
        fun card(start: Long, end: Long) = front(meetings = listOf(meeting("m", "a", start, end)))
        assertTrue(card(now + 30 * MINUTE_MS, now + HOUR_MS) != null)
        assertNull(card(now + 31 * MINUTE_MS, now + HOUR_MS))
        assertTrue(card(now + 1, now + HOUR_MS) != null)
        assertNull(card(now, now + HOUR_MS))
        assertNull(card(now - HOUR_MS, now + 1))
        assertNull(card(now - HOUR_MS, now))
        assertNull(card(at("00:00"), at("00:00", 23)))
        assertNull(front(meetings = listOf(review), profile = PERSONAL))
    }

    @Test fun aReplyBeingWrittenKeepsItsPlace() {
        val items = listOf(HomeFixture.rollout)
        val kept = front(items, chats = listOf(HomeFixture.login), writing = "task:work:rollout")
        assertEquals("task:work:rollout", kept?.key)
        assertEquals("chat:login", front(chats = listOf(HomeFixture.login), writing = "task:work:rollout")?.key)
    }

    @Test fun nothingLeftSaysSoOnce() {
        fun line(items: List<Row>, back: String? = null) =
            quietLine(homeDayOf(items, emptyList(), null, now), now, back)
        val planned = "Nothing is planned for today. What do you want to get done?"
        assertEquals(planned, line(emptyList()))
        assertEquals("Studio is back. $planned", line(emptyList(), back = "Studio is back."))
        val today = listOf(HomeFixture.item("l", "a", "at" to at("23:00")))
        assertEquals("Nothing needs you now.", line(today))
        val day = homeDayOf(today, listOf(review), null, now)
        val time = clock(review.startsAt!!)
        assertEquals("Nothing needs you now. Rollout review is at $time.", quietLine(day, now) { "Rollout review" })
    }

    // Under the brief a task is put off everywhere, its chats one by one on this phone.
    @Test fun theCardsOfTheBriefAreKeptOrPutOffWithUndo() = runTest {
        val d = Desk(this)
        val chats = Card.Chats(listOf(HomeFixture.login, checkout))
        d.does.putOff(chats, at("17:00"))
        assertEquals("The chats come back at 17:00", d.notes.single().first)
        assertEquals(setOf("chat:login", "chat:checkout"), d.log.away.keys)
        d.notes.single().second!!()
        assertEquals(emptySet<String>(), d.log.away.keys)
    }

    @Test fun whatIsBackIsSaidForAWhile() {
        val t = Trouble()
        t.see(offline = false, full = 2, calendar = true, mac = "Studio", now = 1)
        t.see(offline = true, full = null, calendar = false, mac = "Studio", now = 2)
        // Offline nothing is known, so nothing is back.
        assertNull(t.back(2))
        t.see(offline = false, full = 2, calendar = true, mac = "Studio", now = 3)
        assertEquals("Studio is back.", t.back(3))
        t.see(offline = false, full = 2, calendar = false, mac = "Studio", now = 4)
        assertEquals("The calendar is back. Nothing was missed.", t.back(4))
        t.see(offline = false, full = null, calendar = false, mac = "Studio", now = 5)
        assertEquals("The accounts are free again. What waited runs now.", t.back(5))
        assertNull(t.back(5 + 10 * MINUTE_MS))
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
        val notes = mutableListOf<Pair<String, (() -> Unit)?>>()
        val store = CodexStore(scope, { _, _ -> "{}" }, { "{}" }, { true }, {}, { now }, EmptyCoroutineContext)
        val log = CardLog(FakeKv())
        private val opens = object : CardOpens {
            override fun open(to: Opens) { seen += "open" }
            override fun chat(id: String) { seen += "chat:$id" }
            override fun page(route: String) { seen += "page:$route" }
            override fun retry() { seen += "retry" }
        }
        val does = CardDoes(
            log,
            opens,
            TaskActions(store, { text, undo -> notes += text to undo }, { now }),
            ReplyOps(remote, Writes(scope, { false }, {}), store, { _, _ -> }),
            { ask: RowAsk, allow -> seen += "${ask.id}:$allow" },
            { chat, option -> seen += "${chat.id}:$option" },
            { now }
        )

        private val waits = ReplyDesk(SendWait(scope), DraftChange(scope, store, { true }, { _, _, _ -> "{}" }))

        fun reply(r: Row) =
            ReplyEdit(HeldField(store, Unsaved(FakeKv()), r, "draft"), mutableStateOf(false), waits, r.key)
        fun row(r: Row) = store.state.value.items.single { it.id == r.id }
    }

    @Test fun whatYouDidLastStandsOverTheNextCard() = runTest {
        val last = LastDone { now }
        var undone = 0
        assertFalse(last.wrong("Slack is away", HomeFixture.rollout))
        last.say("Order the labels is done", { undone++ })
        val card = task(HomeFixture.rollout)
        assertEquals("Order the labels is done", doneShown(last.line, null, card, now)?.text)
        assertNull(doneShown(last.line, null, card, now + DAY_MS))
        last.takeBack()
        assertEquals(1, undone)
        assertNull(last.line)
        // The card of the reply that was refused says why itself.
        last.open = true
        assertTrue(last.wrong("Slack is away", HomeFixture.rollout))
        assertNull(doneShown(last.line, null, card, now))
        assertEquals("Ada: Slack is away", doneShown(last.line, null, task(HomeFixture.badges), now)?.text)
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
        d.does.putOff(task(HomeFixture.rollout), at("17:05"))
        assertEquals("Ada comes back at 17:05", d.notes.last().first)
        assertEquals(at("17:05"), d.row(HomeFixture.rollout).snoozedUntil)
        assertEquals(now, d.log.firstSeen("task:work:rollout", now))
        assertEquals("task:work:badges", front(d.store.state.value.items)?.key)
        d.does.putOff(task(HomeFixture.badges), at("08:00", 23))
        assertEquals("suggested", d.row(HomeFixture.badges).status)
        assertNull(front(d.store.state.value.items))
        d.notes.first().second!!()
        assertEquals("task:work:rollout", front(d.store.state.value.items)?.key)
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
