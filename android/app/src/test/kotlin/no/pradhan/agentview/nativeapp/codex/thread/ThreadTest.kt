package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SendTo
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.newCapture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.sendTo
import no.pradhan.agentview.nativeapp.codex.showsStop
import no.pradhan.agentview.nativeapp.codex.tabAfter
import no.pradhan.agentview.nativeapp.codex.tasks.NewTask
import no.pradhan.agentview.nativeapp.codex.tasks.listed
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

class ThreadTest {
    private lateinit var zone: ZoneId

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private fun question(id: String, at: Long, profile: String = WORK) = newQuestion("Question $id?", profile, at, id)

    // What the hub writes, a moment after what it answers.
    private fun hub(row: Row, vararg fields: Pair<String, Any?>) =
        edited(row, mapOf(*fields), row.updatedAt + 1).copy(dirty = false)

    private fun task(id: String, at: Long, profile: String = WORK) =
        newCapture("Task $id", "open", profile, at, id = id)

    private fun store(scope: CoroutineScope, cache: File?, pushes: MutableList<String>? = null) = CodexStore(
        scope,
        { _, _ -> throw IOException("offline") },
        { body ->
            pushes?.add(body) ?: throw IOException("offline")
            """{"version":1,"changes":[]}"""
        },
        { true },
        {},
        { now },
        EmptyCoroutineContext,
        cache
    )

    @Test fun messagesStandOldestFirstAndEachDayStartsWithItsLine() {
        val milk = task("milk", at("09:10"))
        val rows = listOf(
            question("later", at("10:00")),
            newTaskCard(milk),
            question("monday", at("14:00", 21)),
            question("friday", at("08:30", 18)),
            question("friday2", at("08:45", 18))
        )
        val thread = threadOf(rows, listOf(milk), null)
        assertEquals(listOf("friday", "friday2", "monday", "milk", "later"), thread.map { it.row.id })
        assertEquals(
            listOf("Fri, 18 Dec 08:30", "Yesterday 14:00", "Today 09:10"),
            thread.filter { it.opensDay }.map { dayLine(it.at, now) }
        )
    }

    @Test fun aFilterShowsOnlyItsProfileAndUnknownOrGoneRowsStayOut() {
        val bank = task("bank", at("09:00"), PERSONAL)
        val moved = task("moved", at("09:30"))
        val gone = task("gone", at("09:40"))
        val rows = listOf(
            question("work", at("08:00")),
            question("home", at("08:10"), PERSONAL),
            newTaskCard(bank),
            newTaskCard(moved),
            newTaskCard(gone),
            hub(question("draft", at("08:20")), "kind" to "draft")
        )
        val items = listOf(bank, moved.copy(deleted = true), moved.copy(profile = PERSONAL), gone.copy(deleted = true))
        fun shown(profile: String?) = threadOf(rows, items, profile).map { it.row.id }
        assertEquals(listOf("work", "home", "bank", "moved"), shown(null))
        assertEquals(listOf("work"), shown(WORK))
        assertEquals(listOf("home", "bank", "moved"), shown(PERSONAL))
    }

    @Test fun olderMessagesComeFiftyAtATime() {
        assertEquals(100, moreMessages(THREAD_PAGE, 120))
        assertEquals(150, moreMessages(100, 120))
        assertEquals(150, moreMessages(150, 120))
    }

    @Test fun aQuestionAskedOfflineIsKeptOverARestartAndThenSent() = runTest {
        val file = File.createTempFile("thread", ".json").also { it.delete() }
        coroutineScope {
            val s = store(this, file)
            assertTrue(ThreadOps(s) { now }.ask("When is the training?", PERSONAL))
        }
        val pushes = mutableListOf<String>()
        val s = store(this, file, pushes)
        s.restore()
        val kept = s.state.value.thread.single()
        assertEquals("When is the training?", kept.text)
        assertEquals(PERSONAL, kept.profile)
        assertEquals(Reply.NotSent, replyOf(kept, reached = false, now))
        assertNull(runningQuestion(listOf(kept), null, reached = false))
        s.sync()
        assertTrue(pushes.single().contains("When is the training?") && pushes.single().contains("asked"))
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun stopAndTryAgainAreTimedAfterWhatTheHubWrote() {
        val asked = question("q", at("10:00"))
        assertEquals(Reply.Working("Sending…"), replyOf(asked, reached = true, now))
        val answering = hub(asked, "state" to "answering", "step" to "Looking in your meetings…")
        assertEquals(Reply.Working("Looking in your meetings…"), replyOf(answering, reached = true, now))
        assertEquals(answering, runningQuestion(listOf(question("next", at("09:00")), answering), null, reached = true))
        assertNull(runningQuestion(listOf(answering), PERSONAL, reached = true))

        // The phone's clock is an hour behind.
        val stopped = edited(answering, STOP, at("09:00"))
        assertTrue(stopped.times.getValue("state") > answering.times.getValue("state"))
        assertEquals(Reply.Stopped, replyOf(stopped, reached = true, now))
        assertNull(runningQuestion(listOf(stopped), null, reached = true))

        val again = edited(stopped, ASK_AGAIN, at("09:00"))
        assertTrue(again.times.getValue("state") > stopped.times.getValue("state"))
        // The step of the first run is not shown for the second.
        assertEquals(Reply.Working("Sending…"), replyOf(again, reached = true, now))
        assertEquals(again, runningQuestion(listOf(again), null, reached = true))
    }

    @Test fun sendIsStopWhileAQuestionRunsButATaskCanBeAdded() {
        assertTrue(showsStop("", SendTo.Task, running = true))
        assertTrue(showsStop("and when?", SendTo.Thread, running = true))
        assertFalse(showsStop("Buy milk", SendTo.Task, running = true))
        assertFalse(showsStop("", SendTo.Task, running = false))
    }

    @Test fun aFailureSaysWhyAndWhenTheLimitEnds() {
        val why = "The work Claude account is at its usage limit."
        fun said(until: Long?) =
            replyOf(hub(question("q", now), "state" to "failed", "error" to why, "until" to until), true, now)
        assertEquals(Reply.Failed(why), said(null))
        assertEquals(Reply.Failed("$why It ends at 18:00."), said(at("18:00")))
        assertEquals(Reply.Failed("$why It ends tomorrow 09:00."), said(at("09:00", 23)))
        assertEquals(Reply.Failed("$why It ends on Fri 09:00."), said(at("09:00", 25)))
        assertEquals(Reply.Failed(why), said(at("12:00")))
    }

    @Test fun undoIsOfferedUntilTheTaskIsChangedDoneOrADayOld() {
        val milk = task("milk", now)
        val card = newTaskCard(milk)
        fun offered(task: Row, later: Long = HOUR_MS) = canUndo(Message(card, task), now + later)
        assertTrue(offered(milk))
        assertFalse(offered(milk, DAY_MS))
        assertFalse(offered(edited(milk, mapOf("title" to "Buy oat milk"), now + 1)))
        assertFalse(offered(edited(milk, mapOf("status" to "done"), now + 1)))
    }

    @Test fun undoRemovesTheTaskAndItsCard() = runTest {
        val s = store(this, null)
        val ops = ThreadOps(s) { now }
        val added = ops.addTask(NewTask("Call the bank", at("10:00", 23)), "Call the bank tomorrow 10", PERSONAL)!!
        val st = s.state.value
        val shown = threadOf(st.thread, st.items, null).single()
        assertEquals("Call the bank tomorrow 10", shown.row.text)
        assertEquals("\u201cCall the bank\u201d is on your list for tomorrow at 10:00.", listed(shown.task!!, now))
        ops.undo(added)
        assertTrue(s.state.value.items.single().deleted && s.state.value.thread.single().deleted)
    }

    @Test fun aQuestionFromTasksGoesToTheThreadAndOneWithAPhotoToAChat() {
        assertEquals(SendTo.Thread, sendTo("When is the training?", AskMode.Ask))
        assertEquals(Tab.Codex, tabAfter(SendTo.Thread, Tab.Tasks))
        assertNull(tabAfter(SendTo.Thread, Tab.Codex))
        assertEquals(SendTo.Task, sendTo("Buy milk", AskMode.Task))
        assertNull(tabAfter(SendTo.Task, Tab.Tasks))
        assertEquals(SendTo.Chat, sendTo("What is this? [Image: /tmp/shelf.jpg] ", AskMode.Ask))
        assertNull(tabAfter(SendTo.Chat, Tab.Tasks))
    }

    @Test fun thePhoneSyncsOftenOnlyWhileAQuestionIsOpen() {
        val asked = question("q", now)
        assertEquals(2_000L, syncEvery(listOf(asked)))
        assertEquals(2_000L, syncEvery(listOf(hub(asked, "state" to "answering"))))
        assertEquals(SYNC_EVERY_MS, syncEvery(listOf(hub(asked, "state" to "done"), asked.copy(deleted = true))))
        assertEquals(SYNC_EVERY_MS, syncEvery(listOf(newTaskCard(task("milk", now)))))
    }

    @Test fun aSourceOpensItsRowOnlyInItsOwnProfileAndFinanceShowsNoAmount() {
        val sync = HomeFixture.meeting("sync", "Weekly sync", at("14:00", 21), at("14:30", 21))
        val secret = sync.copy(id = "secret", profile = PERSONAL)
        val sources = """[{"type":"meeting","id":"sync","title":"x","url":null},""" +
            """{"type":"meeting","id":"secret","title":"y","url":null},""" +
            """{"type":"link","id":null,"title":"Notes","url":"https://www.example.com/notes"},""" +
            """{"type":"link","id":null,"title":"Bad","url":"javascript:alert(1)"},""" +
            """{"type":"finance","id":null,"title":"120 000 kr","url":null}]"""
        val row = hub(question("q", now), "state" to "done", "sources" to sources)
        assertEquals(
            listOf(
                SourceRow("calendar", "Weekly sync", "Yesterday 14:00", Opens.Meeting(sync)),
                SourceRow("link-external", "Notes", "example.com", Opens.Link("https://www.example.com/notes")),
                SourceRow("graph-line", "Finance", null, Opens.Finance)
            ),
            sourceRows(row, CodexState(meetings = listOf(sync, secret)), now)
        )
        assertEquals(emptyList<Source>(), sourcesOf(hub(row, "sources" to "not json")))
    }
}
