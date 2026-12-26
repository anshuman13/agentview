package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlace
import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlaces
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.placeAt
import no.pradhan.agentview.nativeapp.chat.transcript.rowOf
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.SpecComment
import no.pradhan.agentview.nativeapp.net.SubChat
import no.pradhan.agentview.nativeapp.net.SubChatCommit
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class WorkLogicTest {
    private val main = LiveChat("m", "Trip plan", sessionId = "s2", firstSession = "s1")
    private val saved = listOf(
        SavedSession("s1", "Trip", members = listOf("s1", "s2"), buildMembers = listOf("b2")),
        SavedSession("q2", "Cost", sideOf = "s2")
    )
    private val live = listOf(
        main,
        LiveChat("b1", sessionId = "b1", spawnedBy = "s1"),
        LiveChat("q1", sessionId = "q1", sideOf = "s1"),
        LiveChat("b2", sessionId = "b2"),
        LiveChat("q2", sessionId = "q2"),
        LiveChat("x", sessionId = "x")
    )
    private fun over(id: String) = Families(saved, live).over(live.first { it.id == id })

    @Test fun buildsAndSideChatsAreCountedApartAlsoAfterAClearAndARestart() {
        assertEquals(Over("s1", "Trip plan", 1, 2, null, "b2"), over("b1"))
        assertEquals(Over("s1", "Trip plan", 2, 2, "b1", null), over("b2"))
        assertEquals(Over("s1", "Trip plan", 1, 2, null, "q2", true), over("q1"))
        assertEquals(Over("s2", "Trip plan", 2, 2, "q1", null, true), over("q2"))
        assertEquals(listOf("b1", "q1", "b2", "q2"), Families(saved, live).childrenOf(main).map { it.id })
        assertNull(over("m"))
        assertNull(over("x"))
    }

    @Test fun aParentThatIsNotListedStillHasALineBack() {
        val alone = LiveChat("b", sessionId = "b", spawnedBy = "gone")
        assertEquals(Over("gone", ANOTHER_CHAT), Families(emptyList(), listOf(alone)).over(alone))
    }

    private fun brief(n: Int) = "Build run, task $n of 4. Read a.md"
    private fun sub(n: Int, line: String, task: String? = null, commit: String? = null) =
        SubChat("t$n", brief(n), 0, Round(n, line = line, task = task), commit?.let { SubChatCommit(it, line) })

    private fun tasks(vararg states: String) = listOf("One", "Two", "Three", "Four").zip(states)
        .mapIndexed { i, (text, state) -> FlowTask(i + 1, text, state) }

    @Test fun aRoundThatNamesItsTaskGoesToItWhateverTheOrder() {
        val subs = listOf(sub(1, "Did one", "One", "aaaaaaaaaa"), sub(2, "Did three", "Three"))
        assertEquals(
            mapOf(1 to TaskResult("Did one", "aaaaaaa Did one"), 3 to TaskResult("Did three")),
            taskResults(tasks("merged", "working", "merged", "waiting"), subs)
        )
    }

    @Test fun anOlderRoundCountsOnlyWhileTheTasksWereDoneInOrder() {
        val results = taskResults(
            tasks("merged", "waiting", "merged", "waiting"),
            listOf(sub(1, "Did one"), sub(3, "Unsure"))
        )
        assertEquals(mapOf(1 to TaskResult("Did one"), 3 to TaskResult()), results)
    }

    private val flows = Json.parseToJsonElement(File("../../shared/fixtures/build-flow.json").readText()).jsonArray
    private fun flow(name: String): BuildFlow = flows.map { it.jsonObject }
        .first { it.getValue("name").jsonPrimitive.content == name }
        .let { protocolJson.decodeFromJsonElement(it.getValue("want")) }

    // "Next 2 -" is folded, "Next 2 +" open, "Working 2" does not fold.
    private fun shape(flow: BuildFlow, vararg folds: Pair<FlowPart, Boolean>) = flowRows(flow, folds.toMap()).map {
        when (it) {
            is FlowRow.Head -> "${it.part.label} ${it.count}" + (it.open?.let { o -> if (o) " +" else " -" } ?: "")
            is FlowRow.Lane -> it.title
            is FlowRow.Task -> it.task.n
            is FlowRow.Free -> it.text
        }
    }

    @Test fun everyActiveTaskIsOnTopWhateverItsLane() {
        val flow = flow("lanes, a helper sent back, one waiting for its test")
        assertEquals(listOf("Working 2", 3, 5, 6, "Next 2 -", "Done 2 -"), shape(flow))
        assertEquals(
            listOf("Next 2 +", "Chat", 4, "After the others", 7, "Done 2 +", 2, 1),
            shape(flow, FlowPart.Next to true, FlowPart.Done to true).drop(4)
        )
    }

    @Test fun theMainAgentIsFirstAndWhatNobodyWorksOnLast() {
        val flow = flow("the main agent tests a helper's task, its own stays started")
        assertEquals(listOf("Working 2", 4, 3, 2, "Next 1 -", "Done 1 -"), shape(flow))
    }

    @Test fun aTaskNobodyStartedIsNeverAmongTheActiveOnes() {
        val flow = flow("the main agent waits for its helpers, a task nobody started stays waiting")
        assertEquals(listOf("Working 1", 3, "Next 1 +", 2), shape(flow, FlowPart.Next to true).take(4))
    }

    @Test fun whatNeedsYouIsFirstAndOneSetAsideIsApart() {
        assertEquals(
            listOf("Needs you 1", 2, "Next 1 -", "Done 1 -"),
            shape(flow("a blocked task needs you and says what was asked"))
        )
        assertEquals(listOf("Working 1", 2, "Set aside 1", 1), shape(flow("a task set aside is counted and says why")))
    }

    @Test fun startedWorkOfAPausedBuildIsNotCalledWorking() {
        assertEquals(
            listOf("Started 1", 2, "Next 1 -", "Done 1 -"),
            shape(flow("paused by you, the reported step stays"))
        )
    }

    @Test fun theFirstPartIsOpenUntilYouFoldIt() {
        val flow = flow("a merged task shows its commits, or why there are none")
        assertEquals(listOf("Done 3 +", 3, 2, 1), shape(flow))
        assertEquals(listOf("Done 3 -"), shape(flow, FlowPart.Done to false))
    }

    private val tasks = flow("lanes, a helper sent back, one waiting for its test")

    @Test fun theLineAboutFreeHelpersComesAfterTheTasksInWork() {
        val rows = flowRows(tasks, emptyMap(), "1 helper is free.")
        val next = rows.indexOfFirst { it is FlowRow.Head && it.open == false }
        assertEquals(FlowRow.Free("1 helper is free."), rows[next - 1])
        val ended = flowRows(tasks, emptyMap(), ended = true)
        assertNull(ended.filterIsInstance<FlowRow.Head>().last().open)
    }

    private val build = ChatRun("r", kind = "build", setHelpers = 3)
    private val one = listOf(FlowTask(1, "One", "working", agent = "Helper 1", agentId = "h1"))
    private fun lanes(vararg next: FlowTask) = BuildFlow(listOf(FlowLane("", 0, tasks = one + next)))

    @Test fun workingCountsTheHelpersAgainstYourNumber() {
        assertEquals("Working \u00b7 1 of 3 helpers", workingLabel(lanes(), 3))
        assertEquals("Working \u00b7 1 of 1 helper", workingLabel(lanes(), 1))
        // The number was lowered while they work, or is the server's to choose.
        assertEquals("Working \u00b7 1 helper", workingLabel(lanes(), 0))
        assertEquals("Working \u00b7 1 helper", workingLabel(lanes(), null))
        assertEquals("Working", workingLabel(BuildFlow(), null))
    }

    @Test fun freeHelpersSayWhyOnlyWhenItIsKnown() {
        val next = FlowTask(2, "Two", "waiting")
        assertEquals("2 helpers are free.", helpersFree(build, lanes(next)))
        assertEquals("2 helpers are free. No other task is left to start.", helpersFree(build, lanes()))
        assertEquals(
            "2 helpers are free. The build pauses, so no new task starts.",
            helpersFree(build.copy(pausing = true), lanes(next))
        )
        val asks = build.copy(state = "paused", why = "waiting for your approval", needsYou = true)
        assertEquals(
            "2 helpers are free. The next tasks wait for task 8.",
            helpersFree(asks, lanes(next, FlowTask(8, "Eight", "blocked", needs = true)))
        )
        val alone = BuildFlow(lanes().lanes + FlowLane("Last, alone", 0, alone = true, tasks = listOf(next)))
        assertEquals("2 helpers are free. The next tasks start after the others.", helpersFree(build, alone))
    }

    @Test fun nothingIsSaidOfHelpersThatCannotStart() {
        val next = FlowTask(2, "Two", "waiting")
        assertNull(helpersFree(build.copy(setHelpers = 1), lanes(next)))
        assertNull(helpersFree(build.copy(setHelpers = null), lanes(next)))
        assertNull(helpersFree(build.copy(phase = "check"), lanes()))
        assertNull(helpersFree(build.copy(state = "paused", why = "Paused by you"), lanes(next)))
        assertNull(helpersFree(build.copy(state = "done"), lanes(next)))
    }

    @Test fun aTitleLeavesOutItsRequirements() {
        for (codes in listOf("(R1, R3)", "(S3, V1)", "(C2, C4 to C6)", "(R23)")) {
            assertEquals("Page shell", plainTitle("Page shell $codes"))
        }
        for (whole in listOf("Page shell (phone)", "Read (R1) again", "Move to Java (17)")) {
            assertEquals(whole, plainTitle(whole))
        }
    }

    @Test fun aStartedTaskWaitsToMergeOnlyWhileTheBuildRuns() {
        val started = FlowTask(1, "One", "started")
        assertEquals("Helper done, waiting to merge", restLine(started, running = true))
        assertEquals("Started, no agent on it now", restLine(started, running = false))
        assertNull(restLine(FlowTask(1, "One", "waiting"), running = true))
        assertEquals(listOf(false, true), listOf(true, false).map { showsSteps(started, running = it) })
    }

    @Test fun aWaitThatEndsByItselfSaysUntilWhen() {
        fun state(why: String, state: String = "paused") =
            buildState(ChatRun("r", "build", state = state, why = why))
        assertEquals(
            BuildState("Tries again at 02:14", "Connection failed", "Try now", waits = true),
            state("Retrying at 02:14, connection failed")
        )
        assertEquals("Paused \u00b7 continues at 18:02", state("Waiting for the 5-hour reset at 18:02")?.title)
        assertEquals(BuildState("Paused by you", action = "Resume"), state("Paused by you"))
        assertNull(state("", "running"))
        assertEquals("Build all", state(BUILD_APPROVE)?.action)
    }

    @Test fun buildAllIsOffWhileACommentOnTheSpecIsNotSent() {
        val why = "Build all waits until your comment is sent or removed"
        val run = ChatRun(
            "r",
            "build",
            spec = "specs/shops.md",
            state = "paused",
            why = BUILD_APPROVE,
            cwd = "/w/app",
            comments = listOf(SpecComment("It lists all shops.", "Only the open ones")),
            waits = why
        )
        assertEquals(BuildState("The spec waits for your approval", why, "Build all", off = true), buildState(run))
        assertNull(buildMenu(run).goOn)
        assertEquals(1, unsentOn(listOf(run), "/w/app/specs/shops.md"))
        assertEquals(0, unsentOn(listOf(run), "/w/app/specs/other.md"))
        assertEquals(0, unsentOn(listOf(run.copy(state = "done")), "/w/app/specs/shops.md"))
    }

    @Test fun aMergedTaskShowsItsCommitsOrWhyThereAreNone() {
        val tasks = flow("a merged task shows its commits, or why there are none").tasks
        assertEquals("1a2b3c4 Add the header\n5d6e7f8 Test the header", proofText(tasks.first { it.text == "Header" }))
        assertEquals("No commit: It only measures.", proofText(tasks.first { it.text == "Measure" }))
        assertNull(proofText(FlowTask(1, "One", "merged")))
    }

    @Test fun onlyAReportedStepIsMarked() {
        assertEquals(emptyList<StepMark>(), stepMarks(FlowTask(1, "One", "working")))
        assertEquals(
            listOf(StepMark.Done, StepMark.Done, StepMark.Now, StepMark.Ahead),
            stepMarks(FlowTask(1, "One", "working", step = "evaluate"))
        )
        assertEquals(
            listOf(StepMark.Done, StepMark.Ahead, StepMark.Ahead, StepMark.Ahead),
            stepMarks(FlowTask(1, "One", "built"))
        )
    }

    @Test fun aPlaceKeepsItsRowAndThePromptOfItsTurn() {
        val list = listOf(
            FoldRow.Row(Item.Assistant("a2", "", false)),
            FoldRow.Row(Item.User("u2", "", 0, false, false)),
            FoldRow.Row(Item.User("u1", "", 0, false, false))
        )
        assertEquals(ChatPlace("a2", 12, "u2"), placeAt(list, "a2", 12))
        assertNull(placeAt(list, "working", 0))
    }

    @Test fun aPlaceIsThereAfterARestart() {
        val kv = FakeKv()
        val ats = mapOf("a2" to 300L, "u2" to 200L, "u1" to 100L)
        val list = listOf(
            FoldRow.Row(Item.Assistant("a2", "", false)),
            FoldRow.Row(Item.User("u2", "", 0, false, false)),
            FoldRow.Row(Item.User("u1", "", 0, false, false))
        )
        ChatPlaces(kv) { "session" }.apply {
            note("chat", placeAt(list, "u2", 12, ats))
            save()
        }
        // The server gave the chat a new id.
        val place = ChatPlaces(kv) { "session" }.of("chat after")!!
        assertEquals(ChatPlace("u2", 12, "u2", 200), place)
        assertEquals(1, rowOf(list, place, ats))
        assertEquals("a new id is found by its time", 1, rowOf(list, place.copy(key = "x", at = 210), ats))
        assertEquals("not loaded yet", -1, rowOf(list, place.copy(key = "x", at = 50), ats))
    }
}
