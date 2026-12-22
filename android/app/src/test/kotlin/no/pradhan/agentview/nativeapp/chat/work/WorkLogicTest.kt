package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlace
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.placeAt
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.SavedSession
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
        assertEquals(listOf("q1", "q2"), Families(saved, live).sidesOf(main).map { it.id })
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

    private fun shape(rows: List<FlowRow>) = rows.map {
        when (it) {
            is FlowRow.Head -> it.lane.title
            is FlowRow.Task -> it.task.n
            is FlowRow.Idle -> it.text
        }
    }

    @Test fun aFoldedLaneShowsWhatIsWorkedOnAndAnOpenOneAll() {
        val flow = flow("lanes, a helper sent back, one waiting for its test")
        val folded = listOf("Start", "Chat", 3, "Codex", 5, "Pages", 6, "Last, alone")
        assertEquals(folded + "Starts when the other lanes are done", shape(flowRows(flow, emptySet())))
        assertEquals(listOf("Start", "Chat", 2, 3, 4), shape(flowRows(flow, setOf("Chat"))).take(5))
    }

    @Test fun aFoldedLaneKeepsEveryStartedTask() {
        val flow = flow("every task a live agent is on works, and one whose helper ended is started")
        assertEquals(listOf("", 2, 3, 4), shape(flowRows(flow, emptySet())))
    }

    @Test fun aMergedTaskShowsItsCommitsOrWhyThereAreNone() {
        val tasks = flow("a merged task shows its commits, or why there are none").tasks
        assertEquals("1a2b3c4 Add the header\n5d6e7f8 Test the header", proofText(tasks.first { it.text == "Header" }))
        assertEquals("No commit: It only measures.", proofText(tasks.first { it.text == "Measure" }))
        assertNull(proofText(FlowTask(1, "One", "merged")))
        val many = FlowTask(1, "One", "merged", commits = List(5) { SubChatCommit("abcdef$it", "Step $it") })
        assertEquals("and 2 more", proofText(many)?.lines()?.last())
    }

    @Test fun aLaneThatNeedsYouIsFirst() {
        val lane = FlowLane("Codex", 0, tasks = listOf(FlowTask(2, "Two", "blocked", needs = true)))
        val flow = BuildFlow(listOf(FlowLane("Chat", 0, tasks = listOf(FlowTask(1, "One", "waiting"))), lane))
        assertEquals(listOf("Codex", 2, "Chat", "Next: One"), shape(flowRows(flow, emptySet())))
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
}
