package no.pradhan.agentview.nativeapp.codex.thread

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.jobs.newRoutine
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.ui.RingState
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

class RowCardTest {
    private lateinit var zone: ZoneId

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private fun row(kind: String, state: String, vararg more: Pair<String, Any?>, text: String = "compare the venues") =
        edited(newQuestion(text, WORK, at("11:19"), "r"), mapOf("kind" to kind, "state" to state, *more), at("11:20"))
            .copy(dirty = false)

    private val venues = """{"title":"Comparing venues","steps":[{"text":"Harbour Hall","done":true},""" +
        """{"text":"The Old Mill","done":false},{"text":"Garden House","done":false}],"now":"Reading now",""" +
        """"ask":null,"said":[],"session":null,"started_at":${at("11:20")},"ended_at":${at("11:31")},""" +
        """"notes":"","links":[],"spent":0}"""
    private val asking = """{"title":"Comparing venues","steps":[],"now":null,""" +
        """"ask":{"text":"Leave Garden House out?","choices":["Leave it out","Draft the mail"]}}"""
    private val disk = """{"name":"Check disk space","prompt":"Check the disk.","schedule":"weekly mon 09:00",""" +
        """"when":"Every Monday 09:00","quiet":1,"tells":"Tells you only when it finds something"}"""

    private fun job(state: String, step: String = venues, vararg more: Pair<String, Any?>) =
        row(JOB, state, "step" to step, *more)

    private fun proposal(state: String = PROPOSED, step: String = disk, vararg more: Pair<String, Any?>) =
        row(ROUTINE, state, "step" to step, *more, text = "every monday check the disk")

    private fun ran(state: String, vararg more: Pair<String, Any?>) =
        row(ROUTINE_RUN, state, "item_id" to "disk", *more, text = "Check disk space")

    private val saved = newRoutine(WORK, formOf(proposal())!!, now, "disk")

    private fun card(row: Row, jobs: List<Row> = listOf(saved), reached: Boolean = true) =
        rowCard(row, jobs, reached, now)!!

    private val RowCard.labels get() = buttons.map { it.label }

    private fun store(scope: CoroutineScope, vararg rows: Row) = CodexStore(
        scope,
        { _, _ -> throw IOException("offline") },
        { throw IOException("offline") },
        { true },
        {},
        { now },
        EmptyCoroutineContext,
        null
    ).also { s -> rows.forEach(s::add) }

    private val CodexStore.row get() = state.value.thread.single()

    @Test fun theThreadShowsTheThreeKindsAndOnlyThem() {
        val rows = listOf(job("answering"), proposal().copy(id = "p"), ran("done").copy(id = "x"))
        assertEquals(3, threadOf(rows, emptyList(), WORK).size)
        assertEquals(0, threadOf(rows, emptyList(), PERSONAL).size)
        assertNull(rowCard(row("question", "done"), emptyList(), true, now))
    }

    @Test fun aJobAtWorkShowsItsStepsAndStop() {
        val c = card(job("answering"))
        assertEquals("Comparing venues", c.title)
        assertEquals("Started 11:20 · 1 of 3 done", c.line)
        assertEquals(
            listOf(
                StepLine("Harbour Hall", RingState.Done),
                StepLine("The Old Mill", RingState.Working, "Reading now"),
                StepLine("Garden House", RingState.Task)
            ),
            c.steps
        )
        assertEquals(listOf("Stop"), c.labels)
        val bare = card(job("answering", """{"title":"Looking","now":"Looking in Slack…"}"""))
        assertEquals(listOf(StepLine("Looking in Slack…", RingState.Working)), bare.steps)
    }

    @Test fun aJobThatHasNotStartedSaysSo() {
        assertEquals("Starts soon", card(job("asked")).line)
        assertEquals(listOf("Stop"), card(job("asked")).labels)
        val unsent = job("asked").copy(dirty = true)
        assertEquals("Sending…", card(unsent).line)
        assertEquals("Not sent. It goes when Mordin answers again.", card(unsent, reached = false).line)
    }

    @Test fun aWaitingJobAsksWithItsChoices() {
        val c = card(job(WAITING, asking))
        assertEquals("Leave Garden House out?", c.say)
        assertEquals("Waiting for you" to LineTone.Wait, c.line to c.tone)
        assertEquals(listOf("Leave it out", "Draft the mail"), c.labels)
        assertEquals(RowPress.Stop, c.aside?.press)
        assertFalse(ownLines(c.buttons))
        assertTrue(ownLines(listOf(c.buttons[0], RowButton(RowPress.Answer, "Draft a mail to the venue"))))
    }

    @Test fun aFinishedJobHasOpenAndOffersOneTask() {
        val answer = "Harbour Hall fits best.\n\n- Room for 100"
        val c = card(job("done", venues, "answer" to answer))
        assertEquals("Harbour Hall fits best.", c.say)
        assertEquals("3 steps · 11:31", c.line)
        assertEquals(listOf("Make a task", "Open"), c.labels)
        assertEquals(listOf("Open"), card(job("done", venues, "answer" to answer, "item_id" to "t")).labels)
    }

    @Test fun codeWorkIsOfferedAsASession() {
        val session = """"session":{"title":"Fix login","prompt":"Fix it"}"""
        val offered = card(job("done", """{"title":"Fix login",$session}""", "answer" to "This changes code."))
        assertEquals("A session on your Mac", offered.line)
        assertEquals("This changes code.", offered.say)
        assertEquals(listOf("Start session"), offered.labels)
        // Offered beside a result, it is started from the open result.
        val beside = card(job("done", venues.replace(""""session":null""", session), "answer" to "Done."))
        assertEquals("3 steps · 11:31 · with a session to start", beside.line)
        assertEquals(listOf("Make a task", "Open"), beside.labels)
    }

    @Test fun aFailedOrStoppedJobHasTryAgain() {
        val c = card(job("failed", venues, "error" to "The limit was reached.", "until" to at("18:00")))
        assertEquals("Failed: The limit was reached. It ends at 18:00." to LineTone.Bad, c.line to c.tone)
        assertEquals(listOf("Try again"), c.labels)
        assertEquals("Failed: Mordin could not finish this.", card(job("failed")).line)
        assertEquals("Stopped", card(job("stopped")).line)
        assertEquals(listOf("Try again"), card(job("stopped")).labels)
    }

    @Test fun aCardThatCannotBeReadStillShows() {
        for (step in listOf("not json", "[]", """{"steps":"three"}""", "")) {
            assertEquals("compare the venues", card(job("answering", step)).title)
            assertNull(waitingJob(listOf(job(WAITING, step)), null))
            val c = card(proposal(step = step), emptyList())
            assertEquals("This proposal could not be read. Ask for it again.", c.line)
            assertTrue(c.buttons.isEmpty())
            assertNull(formOf(proposal(step = step)))
        }
        assertTrue(card(job("later")).buttons.isEmpty())
        assertEquals("Comparing venues", card(job("answering", venues.replace("\"spent\"", "\"extra\""))).title)
    }

    @Test fun aTappedAndATypedAnswerGoWithTheStateInOneEdit() = runTest {
        for (text in listOf("Leave it out", "  ask them for a price ")) {
            val s = store(this, job(WAITING, asking))
            assertTrue(ThreadOps(s) { now }.answer(s.row, text))
            assertEquals(text.trim(), s.row.str("answer"))
            assertEquals("asked", s.row.str("state"))
            assertEquals(s.row.times["state"], s.row.times["answer"])
            // A second tap finds that it no longer waits.
            assertFalse(ThreadOps(s) { now }.answer(job(WAITING, asking), "Draft the mail"))
            assertEquals(text.trim(), s.row.str("answer"))
        }
    }

    @Test fun theBoxAnswersTheJobUntilTheChipIsTapped() {
        val mine = job(WAITING, asking)
        assertEquals(mine, waitingJob(listOf(job("done"), mine), null))
        assertNull(waitingJob(listOf(mine), PERSONAL))
        assertNull(waitingJob(listOf(mine.copy(deleted = true)), null))
        assertTrue(answersJob("Buy milk", null, mine))
        assertFalse(answersJob("Buy milk", null, null))
        assertFalse(answersJob("See [Image: /tmp/a.jpg]", null, mine))
        val task = nextPick("Buy milk", null, mine)
        assertEquals(AskMode.Task, task)
        assertFalse(answersJob("Buy milk", task, mine))
        assertEquals(AskMode.Ask, nextPick("Buy milk", task, mine))
        assertNull(nextPick("Buy milk", AskMode.Ask, mine))
        assertEquals(AskMode.Ask, nextPick("Buy milk", null, null))
    }

    @Test fun stopAndTryAgainWriteTheStateOfAJob() = runTest {
        val s = store(this, job("answering"))
        val ops = ThreadOps(s) { now }
        ops.stop(s.row)
        assertEquals("stopped", s.row.str("state"))
        ops.askAgain(s.row)
        assertEquals("asked", s.row.str("state"))
    }

    @Test fun aJobIsSyncedOftenButHoldsNoQuestionBack() {
        for (state in listOf("asked", "answering")) assertEquals(2_000L, syncEvery(listOf(job(state))))
        assertEquals(SYNC_EVERY_MS, syncEvery(listOf(job(WAITING, asking), ran("answering"), proposal())))
        assertNull(runningQuestion(listOf(job("answering")), null, reached = true))
        assertTrue(isSettled(job("answering")))
    }

    @Test fun aTaskIsMadeOnceAndUndoOffersItAgain() = runTest {
        val s = store(this, job("done", venues, "answer" to "Harbour Hall fits best."))
        val ops = ThreadOps(s) { now }
        val task = ops.makeTask(s.row)!!
        assertEquals("Comparing venues" to "Harbour Hall fits best.", task.title to task.text)
        assertEquals(task.id, s.row.str("item_id"))
        assertNull(ops.makeTask(job("done")))
        assertEquals(1, s.state.value.items.size)
        ops.undoTask(s.row, task)
        assertTrue(s.state.value.items.single().deleted)
        assertEquals(listOf("Make a task", "Open"), card(s.row).labels)
    }

    @Test fun aProposedRoutineSaysWhatItDoesAndIsNotSavedBeforeStart() = runTest {
        val s = store(this, proposal())
        val c = card(s.row)
        assertEquals("Check disk space", c.title)
        assertEquals("Every Monday 09:00 · tells you only when it finds something", c.line)
        assertEquals(listOf("Change", "Start"), c.labels)
        assertNotNull(formOf(s.row))
        assertTrue(s.state.value.jobs.isEmpty() && s.row.str("state") == PROPOSED)

        val ops = ThreadOps(s) { now }
        assertTrue(ops.start(s.row))
        // Mordin saves it, so the phone makes no row of its own.
        assertTrue(s.state.value.jobs.isEmpty())
        assertEquals("started" to null, s.row.str("state") to s.row.str("item_id"))
        assertFalse(ops.start(proposal()))
        val cron = disk.replace("weekly mon 09:00", "30 7 * * 1-5").replace("\"Every Monday 09:00\"", "null")
        assertEquals("Weekdays 07:30 · tells you only when it finds something", card(proposal(step = cron)).line)
    }

    @Test fun changeOpensTheFormFilledInAndItsRoutineTakesThePlace() = runTest {
        val s = store(this, proposal())
        val form = formOf(s.row)!!
        assertEquals("Check disk space" to "Check the disk.", form.name to form.prompt)
        assertEquals("weekly mon 09:00" to true, form.schedule to form.quiet)
        assertNull(form.tools)

        val routine = newRoutine(WORK, form.copy(name = "Disk", time = "10:00"), now, "own")
        assertNull(routine.str("tools"))
        val ops = ThreadOps(s) { now }
        assertTrue(ops.startAs(s.row, routine))
        assertEquals("started" to "own", s.row.str("state") to s.row.str("item_id"))
        assertEquals("own", s.state.value.jobs.single().id)
        val c = card(s.row.copy(dirty = false), s.state.value.jobs)
        assertEquals("Disk" to "Started · Mondays 10:00", c.title to c.line)
        assertEquals(listOf("Open routine"), c.labels)
        // Started meanwhile, it does not get a second routine.
        assertFalse(ops.startAs(proposal(), routine.copy(id = "second")))
        assertEquals(1, s.state.value.jobs.size)
        ops.undoStart(s.row, routine)
        assertTrue(s.state.value.jobs.single().deleted)
        assertEquals(listOf("Change", "Start"), card(s.row.copy(dirty = false), emptyList()).labels)
    }

    @Test fun aStartedOrFailedProposalHasNothingToStart() {
        val waits = card(proposal("started").copy(dirty = true), emptyList(), reached = false)
        assertEquals("Not sent. It goes when Mordin answers again.", waits.line)
        assertTrue(card(proposal("started"), emptyList()).buttons.isEmpty())
        val failed = card(proposal("failed", disk, "error" to "The time of this routine has passed."))
        assertEquals("Failed: The time of this routine has passed." to LineTone.Bad, failed.line to failed.tone)
        assertTrue(failed.buttons.isEmpty())
        assertEquals(listOf("Change", "Start"), card(proposal("stopped")).labels)
    }

    @Test fun aRoutinesResultShowsWhatItFoundOrWhyItFailed() {
        val found = card(ran("done", "answer" to "The Mac has 38 GB free."))
        assertEquals("Check disk space" to "Today 11:19", found.title to found.line)
        assertEquals("The Mac has 38 GB free.", found.say)
        assertEquals(listOf("Open routine"), found.labels)
        assertEquals(listOf("Open routine", "Open"), card(ran("done", "answer" to "Full.\n\nMore.")).labels)

        val failed = card(ran("failed", "error" to "\nCould not reach the Mac\nat line 3"))
        assertEquals("Failed: Could not reach the Mac" to LineTone.Bad, failed.line to failed.tone)
        assertEquals(listOf("Open routine", "Try again"), failed.labels)
        assertTrue(card(ran("failed"), emptyList()).buttons.isEmpty())
        assertEquals("Running again…", card(ran("asked")).line)
        assertEquals(listOf("Open routine"), card(ran("answering")).labels)
        assertEquals("Stopped", card(ran("stopped")).line)
    }

    @Test fun tryAgainAsksForAnotherRun() = runTest {
        val s = store(this, ran("failed"))
        ThreadOps(s) { now }.askAgain(s.row)
        assertEquals("asked", s.row.str("state"))
    }
}
