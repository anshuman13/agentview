package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.codex.AskFirst
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.FakeRemote
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyDesk
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendTo
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.codex.askFirstOf
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.sendingLine
import no.pradhan.agentview.nativeapp.codex.sendingTitle
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.Writes
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

private const val CHANGED = "Monday 18 January works."
private const val ANSWER = """{"kind":"changed","draft":"$CHANGED","note":"Changed the date"}"""

@OptIn(ExperimentalCoroutinesApi::class)
class DraftReplyTest {
    private lateinit var zone: ZoneId

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private val slack = HomeFixture.rollout
    private val mail = HomeFixture.item(
        "gmail:thread-0001",
        "Which day suits you?",
        "source" to "gmail",
        "people" to "Ada Lovelace",
        "source_url" to "https://mail.example.com/thread-0001",
        "draft" to "Friday suits me."
    ).copy(profile = PERSONAL)

    // The app with one ask on the card. closing its scope is closing the app.
    private inner class Phone(test: TestScope, val row: Row = slack) {
        val app = CoroutineScope(test.coroutineContext + Job())
        val remote = FakeRemote()
        val notices = mutableListOf<String>()
        val asked = mutableListOf<String>()
        val went = mutableListOf<SendTo?>()
        var answer: () -> String = { ANSWER }
        var clock = now
        val kv = FakeKv()
        val store = CodexStore(app, { _, _ -> "{}" }, { "{}" }, { true }, {}, { now }, EmptyCoroutineContext)
        val change = DraftChange(app, store, { true }, { r, draft, text ->
            asked += "${r.profile}:${r.id}:$draft:$text"
            answer()
        }, { now })
        val wait = SendWait(app, kv) { clock }
        val ops = ReplyOps(remote, Writes(app, { false }, { notices += it }), store, { t, _ -> notices += t })
        val reply = ReplyEdit(
            HeldField(store, Unsaved(FakeKv()), row, "draft"),
            mutableStateOf(false),
            ReplyDesk(wait, change),
            row.key
        )
        val shown get() = store.current(row)

        init {
            store.add(row)
        }

        fun type(text: String) = change.write(OpenDraft(shown, reply), text) { went += it }
        fun send() = reply.send(ops, shown)
    }

    private fun phone(row: Row = slack, block: suspend TestScope.(Phone) -> Unit) = runTest {
        val p = Phone(this, row)
        block(p)
        p.app.cancel()
    }

    @Test fun aReplyCutOffByClosingTheAppIsSaidOnceAtTheNextStart() = phone { p ->
        p.send()
        runCurrent()
        p.app.cancel()
        val next = SendWait(this, p.kv)
        assertEquals("Not sent, the app was closed: your reply to Ada", next.cutOff())
        assertNull(next.cutOff())
        assertEquals(emptyList<String>(), p.remote.calls)
    }

    private val posters = slack.copy(
        f = slack.f + mapOf(
            "draft" to toJson("The files are under Shared. I will ask Alan for the posters."),
            "ask_first" to toJson(
                """{"who":"Alan","id":"U0ALAN","question":"Do you have the posters?","will":"I will ask Alan",""" +
                    """"did":"I asked Alan"}"""
            )
        )
    )

    @Test fun askAlanFirstSendsTheQuestionAndKeepsTheReply() = phone(posters) { p ->
        assertEquals("Ask Alan first", p.reply.toAsk(p.shown)!!.label)
        p.reply.ask(p.ops, p.shown)
        runCurrent()
        assertEquals("Asking Alan", p.reply.asking!!.sending)
        assertEquals(emptyList<String>(), p.remote.calls)
        p.reply.undo()
        advanceUntilIdle()
        assertEquals(emptyList<String>(), p.remote.calls)

        p.remote.asks = { error("Slack is away") }
        p.reply.ask(p.ops, p.shown)
        advanceUntilIdle()
        assertTrue(p.reply.error.isNotEmpty())
        assertTrue("I will ask Alan" in p.reply.text(p.shown))

        p.remote.asks = { """{"status":"asked","at":1}""" }
        p.reply.ask(p.ops, p.shown)
        advanceUntilIdle()
        assertEquals("ask:rollout:${p.reply.text(p.shown)}", p.remote.calls.last())
        assertNull(p.reply.sending)
        assertNull(p.wait.sent)
    }

    @Test fun onceAskedTheReplySaysSoAndNobodyIsAskedAgain() {
        val asked = askFirstOf(posters)!!.copy(at = at("09:44"))
        assertEquals("I asked Alan at 09:44, so the reply can say so.", asked.askedLine(now))
        assertNull(AskFirst("Alan", "?", "a", "b").askedLine(now))
    }

    @Test fun onlyTheHubsOwnWordSaysThatAReplyWasSent() = phone { p ->
        p.remote.reply = "{}"
        p.send()
        advanceUntilIdle()
        assertNull(p.wait.sent)
        assertEquals("Reply not sent", p.reply.error)
        assertFalse("Reply sent" in p.notices)
    }

    @Test fun aReplyThatWentOutIsNotSaidAtTheNextStart() = phone { p ->
        p.send()
        advanceUntilIdle()
        assertNull(SendWait(this, p.kv).cutOff())
    }

    @Test fun aLineInTheBoxChangesTheDraftOnTheSameCard() = phone { p ->
        p.type("make it the 18th")
        runCurrent()
        assertEquals(listOf("work:rollout:${slack.draft}:make it the 18th"), p.asked)
        assertEquals(CHANGED, p.shown.draft)
        assertEquals(CHANGED, p.reply.text(p.shown))
        assertEquals("Changed the date", p.change.line(p.shown))
        assertEquals(listOf<SendTo?>(null), p.went)
        // The note is about this draft only.
        assertNull(p.change.line(slack))
        assertEquals(emptyList<String>(), p.remote.calls)
        p.send()
        advanceUntilIdle()
        assertEquals(listOf("send:rollout:true:$CHANGED"), p.remote.calls)
    }

    @Test fun anEditedDraftIsChangedAsItReads() = phone { p ->
        p.reply.edit("Tuesday works")
        p.type("make it the 18th")
        assertFalse(p.reply.editing)
        assertTrue(p.reply.busy)
        assertEquals("Changing the draft…", p.change.line(p.shown))
        // Nothing goes out while it is being changed.
        p.send()
        runCurrent()
        assertEquals(listOf("work:rollout:Tuesday works:make it the 18th"), p.asked)
        assertEquals(CHANGED, p.reply.text(p.shown))
        advanceUntilIdle()
        assertEquals(emptyList<String>(), p.remote.calls)
    }

    @Test fun aQuestionOrATaskGoesTheWayItDoesToday() = phone { p ->
        p.answer = { """{"kind":"question"}""" }
        p.type("when is the training?")
        runCurrent()
        p.answer = { """{"kind":"task"}""" }
        p.type("buy milk")
        runCurrent()
        assertEquals(listOf<SendTo?>(SendTo.Thread, SendTo.Task), p.went)
        assertEquals(slack.draft, p.shown.draft)
        assertNull(p.change.line(p.shown))
        assertEquals("", p.reply.error)
    }

    @Test fun aFailedChangeSaysWhyAndKeepsTheTextAndTheDraft() = phone { p ->
        p.answer = { throw ApiError("The work Claude account is at its usage limit.", 502, at("18:30")) }
        p.type("make it the 18th")
        runCurrent()
        assertEquals("The work Claude account is at its usage limit. It ends at 18:30.", p.reply.error)
        p.answer = { """{"kind":"poem"}""" }
        p.type("make it the 18th")
        runCurrent()
        assertEquals("Mordin could not change this draft.", p.reply.error)
        // The box is cleared only when done runs.
        assertEquals(emptyList<SendTo?>(), p.went)
        assertEquals(slack.draft, p.shown.draft)
        assertFalse(p.reply.busy)
    }

    @Test fun theOtherReplyThatWasChangedBecomesTheDraft() {
        val both = """[{"label":"Yes","draft":"Yes."},{"label":"No","draft":"No."}]"""
        val row = slack.copy(f = slack.f + mapOf("draft" to toJson("Yes."), "solutions" to toJson(both)))
        val next = row.copy(f = row.f + draftPatch(row, 1, "No, sorry.").mapValues { toJson(it.value) })
        assertEquals(listOf("No" to "No, sorry.", "Yes" to "Yes."), replyDrafts(next).map { it.label to it.draft })
        assertEquals(mapOf("draft" to "Sure."), draftPatch(row, 0, "Sure."))
    }

    @Test fun theBoxChangesTheDraftUntilAnotherWayIsPicked() {
        val text = "make it the 18th"
        assertTrue(changesDraft(text, null, open = true))
        assertFalse(changesDraft(text, null, open = false))
        assertFalse(changesDraft(text, AskMode.Task, open = true))
        assertFalse(changesDraft(" ", null, open = true))
        assertEquals(AskMode.Task, nextPick(text, null, open = true))
        assertEquals(AskMode.Ask, nextPick(text, AskMode.Task, open = true))
        assertNull(nextPick(text, AskMode.Ask, open = true))
        assertEquals(AskMode.Ask, nextPick(text, null, open = false))
    }

    @Test fun onlyAnOpenDraftOfTheShownProfileIsChanged() = phone { p ->
        val open = OpenDraft(p.shown, p.reply)
        assertNull(p.change.openFor(null))
        p.change.open = open
        assertEquals(open, p.change.openFor(null))
        assertEquals(open, p.change.openFor("work"))
        assertNull(p.change.openFor(PERSONAL))
        p.store.update(p.shown, mapOf("status" to "done"))
        assertNull(p.change.openFor(null))
    }

    @Test fun aReplyGoesOutFiveSecondsAfterSend() = phone { p ->
        p.clock = at("16:06")
        p.send()
        assertEquals("Sending to Ada", sendingTitle(p.reply.sending!!, slack))
        assertEquals("Goes out in 5 seconds", sendingLine(p.reply.sending!!))
        assertEquals(listOf(Press.Undo), sendingButtons(p.reply.sending!!))
        assertEquals(setOf(slack.key), p.wait.held)
        advanceTimeBy(4_999)
        assertEquals("Goes out in 1 second", sendingLine(p.reply.sending!!))
        assertEquals(emptyList<String>(), p.remote.calls)
        advanceTimeBy(2)
        assertEquals(listOf("send:rollout:false:${slack.draft}"), p.remote.calls)
        val sent = p.wait.sent!!
        assertEquals("Sent to Ada", sendingTitle(sent, sent.row))
        assertEquals("16:06 · Open in Slack", sentLine(sent))
        assertEquals(HomeFixture.LINK, sent.url)
        // A second tap before the sync closed the task sends nothing more.
        p.send()
        advanceTimeBy(10_000)
        assertEquals(1, p.remote.calls.size)
    }

    @Test fun theSentCardStaysUntilSomethingNewerIsSaid() {
        val sent = Sending.Sent(slack, now, null)
        val said = { at: Long -> Message(newQuestion("When?", "work", at)) }
        assertEquals(sent, sentShown(sent, null, null))
        assertEquals(sent, sentShown(sent, said(now - 1), "work"))
        assertNull(sentShown(sent, said(now + 1), null))
        assertNull(sentShown(sent, null, PERSONAL))
        assertEquals("16:05", sentLine(sent))
    }

    @Test fun undoWithinTheFiveSecondsSendsNothing() = phone { p ->
        p.reply.edit("Tuesday works")
        p.send()
        advanceTimeBy(4_999)
        p.reply.undo()
        advanceTimeBy(HOUR_MS)
        assertEquals(emptyList<String>(), p.remote.calls)
        assertNull(p.reply.sending)
        // The edit is still there, and Send works again.
        assertEquals("Tuesday works", p.reply.text(p.shown))
        p.send()
        advanceTimeBy(5_001)
        assertEquals(listOf("send:rollout:true:Tuesday works"), p.remote.calls)
        p.reply.undo()
        assertTrue(p.reply.sending is Sending.Sent)
    }

    @Test fun anAppThatClosesDuringTheWaitSendsNothingAndKeepsTheDraft() = phone { p ->
        p.send()
        advanceTimeBy(4_999)
        p.app.cancel()
        advanceTimeBy(HOUR_MS)
        assertEquals(emptyList<String>(), p.remote.calls)
        assertEquals(slack.draft, p.shown.draft)
        assertEquals("open", p.shown.status)
    }

    @Test fun aWaitThatAndroidHeldUpSendsNothing() = phone { p ->
        p.send()
        runCurrent()
        p.clock = now + HOUR_MS
        advanceTimeBy(6_000)
        assertEquals(emptyList<String>(), p.remote.calls)
        assertEquals("Not sent, the app was in the background", p.reply.error)
    }

    @Test fun anAskClosedDuringTheWaitIsNotAnswered() = phone { p ->
        p.send()
        p.store.update(p.shown, mapOf("status" to "done"))
        advanceTimeBy(6_000)
        assertEquals(emptyList<String>(), p.remote.calls)
        assertEquals("Not sent, this was closed meanwhile", p.reply.error)
    }

    @Test fun aMailIsAnsweredFromTheProfileItCameTo() = phone(mail) { p ->
        p.remote.reply = """{"status":"sent","url":"https://mail.example.com/sent","at":${at("14:02")}}"""
        p.send()
        advanceTimeBy(5_001)
        assertEquals(listOf("mail:personal:gmail:thread-0001:Friday suits me."), p.remote.calls)
        assertEquals("14:02 · Open in Gmail", sentLine(p.wait.sent!!))
        assertEquals("https://mail.example.com/sent", p.wait.sent!!.url)
    }

    @Test fun aMailThatWasNotSentSaysWhy() {
        val url = "https://mail.example.com/thread-0001"
        fun outcome(status: String) = phone(mail) { p ->
            p.remote.reply = """{"status":"$status","url":"$url","at":null}"""
            p.send()
            advanceTimeBy(5_001)
            assertNull(p.wait.sent)
            assertNull(p.reply.sending)
            if (status == "answered") {
                // The hub closes the task, so a notice says it.
                assertEquals("", p.reply.error)
                assertEquals(listOf("Not sent: the thread already has an answer"), p.notices)
            } else {
                assertEquals("Not sent: the thread changed since the draft", p.reply.error)
            }
            assertEquals(mail.draft, p.shown.draft)
        }
        outcome("answered")
        outcome("changed")
    }

    @Test fun aGmailConnectionThatMayNotSendSaysSo() = phone(mail) { p ->
        val why = "The personal Gmail connection may not send mail, so nothing was sent."
        p.remote.fail = why
        p.remote.code = 403
        p.send()
        advanceTimeBy(5_001)
        assertEquals(why, p.reply.error)
        assertNull(p.wait.sent)
        assertFalse(p.reply.busy)
        assertEquals(mail.draft, p.reply.text(p.shown))
    }

    @Test fun onlyAMailInItsOwnThreadHasSend() {
        assertEquals(1, replyDrafts(mail).size)
        assertEquals(0, replyDrafts(mail.copy(id = "said:gmail:thread-0001")).size)
        assertEquals(0, replyDrafts(mail.copy(f = mail.f + ("status" to toJson("done")))).size)
        assertEquals(0, replyDrafts(mail.copy(f = mail.f + ("source" to toJson("linear")))).size)
    }

    // A new caller has to be a tap on Send, and is added here.
    @Test fun nothingButSendCallsWhatPostsAReply() {
        val main = File("src/main/kotlin")
        fun callers(call: Regex) = main.walk().filter { it.extension == "kt" }
            .filter { f -> f.readLines().any { call.containsMatchIn(it) && "fun " !in it } }
            .map { it.name }.toSortedSet().toList()
        assertEquals(listOf("ReplyLogic.kt"), callers(Regex("""\b(sendReply|sendMail)\b""")))
        assertEquals(listOf("ReplyEdit.kt", "SameSend.kt"), callers(Regex("""replies\.send\(""")))
        assertEquals(listOf("SamePage.kt"), callers(Regex("""\bSameSend\(""")) - "SameSend.kt")
        assertEquals(listOf("CardDoes.kt", "DraftedReply.kt"), callers(Regex("""\.send\(replies""")))
        val routes = Regex("""assistant/(slack|gmail)/reply""")
        assertEquals(listOf("Api.kt"), callers(routes))
    }
}
