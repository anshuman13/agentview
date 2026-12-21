package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.buildTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.chatCost
import no.pradhan.agentview.nativeapp.chat.transcript.exploreLabel
import no.pradhan.agentview.nativeapp.chat.transcript.exploreRuns
import no.pradhan.agentview.nativeapp.chat.transcript.runningStep
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.TurnTokens
import no.pradhan.agentview.nativeapp.ops.Agent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StepsTest {
    private fun obj(vararg p: Pair<String, String>): JsonObject = buildJsonObject { p.forEach { (k, v) -> put(k, v) } }
    private fun use(
        id: String,
        name: String,
        input: JsonObject = obj(),
        at: Long = 0,
        parent: String? = null
    ) = ChatEvent(
        id,
        "tool_use",
        name = name,
        input = input,
        at = at,
        parent = parent
    )
    private fun res(id: String, of: String, text: String = "", err: Boolean = false, at: Long = 0) = ChatEvent(
        id,
        "tool_result",
        toolUseId = of,
        text = text,
        isError = err,
        at = at
    )

    @Test
    fun pairsToolUseWithItsResult() {
        val items = buildTranscript(
            listOf(
                ChatEvent("u", "user", text = "go"),
                use("t1", "Bash", obj("command" to "ls")),
                res("r1", "t1", "a.txt", at = 3000),
                ChatEvent("a", "assistant", text = "done")
            )
        )
        assertEquals(listOf("User", "Step", "Assistant"), items.map { it::class.simpleName })
        assertEquals("a.txt", (items[1] as Item.Step).result?.text)
    }

    @Test
    fun hidesTheRoundLineOfALoopReply() {
        val items = buildTranscript(
            listOf(
                ChatEvent("a", "assistant", text = "Fixed the test.\n\nROUND: done fixed the test"),
                ChatEvent("b", "assistant", text = "ROUND: nothing")
            )
        )
        assertEquals("Fixed the test.", (items.single() as Item.Assistant).text)
    }

    @Test
    fun mergesConsecutiveEditsOfOneFileAndKeepsFailures() {
        val edit = { id: String, a: String, b: String ->
            use(
                id,
                "Edit",
                obj("file_path" to "/x/a.kt", "old_string" to a, "new_string" to b)
            )
        }
        val items = buildTranscript(
            listOf(edit("e1", "one", "two\nthree"), res("r1", "e1"), edit("e2", "x", "y"), res("r2", "e2"))
        )
        val f = items.single() as Item.File
        assertEquals(2, f.uses.size)
        assertEquals(3, f.add)
        assertEquals(2, f.del)
        val failed = buildTranscript(listOf(edit("e1", "a", "b"), res("r1", "e1", "No such file", err = true)))
        val ff = failed.single() as Item.File
        assertEquals("No such file", ff.error)
        assertEquals(0, ff.add)
    }

    @Test
    fun nestsSubAgentStepsAndTracksRunning() {
        val agent = use("ag", "Agent", obj("description" to "Look"))
        val child = use("c1", "Read", obj("file_path" to "/a"), parent = "ag")
        val running = buildTranscript(listOf(agent, child)).single() as Item.Agent
        assertTrue(running.running)
        assertEquals(1, running.steps.size)
        val done = buildTranscript(listOf(agent, child, res("r", "ag", "report", at = 5))).single() as Item.Agent
        assertFalse(done.running)
    }

    @Test
    fun costAddsEachResultPricedFromItsTokens() {
        val r = { c: Double ->
            ChatEvent(
                "r$c",
                "result",
                tokens = TurnTokens("gpt-6-luna", output = Math.round(c * 2e6))
            )
        }
        assertEquals(0.5 + 0.8 + 0.2, chatCost(listOf(r(0.5), r(0.8), r(0.2))), 1e-9)
    }

    @Test
    fun aSpokenPromptKeepsItsVoiceFlag() {
        val users = buildTranscript(
            listOf(ChatEvent("u1", "user", text = "hi", voice = true), ChatEvent("u2", "user", text = "yo"))
        ).filterIsInstance<Item.User>()
        assertTrue(users[0].voice)
        assertFalse(users[1].voice)
    }

    @Test
    fun foldsRunsOfFinishedReadsAndSearches() {
        val items = buildTranscript(
            listOf(
                use("a", "Read", obj("file_path" to "/r/a.kt")), res("ra", "a"),
                use("b", "Grep", obj("pattern" to "x")), res("rb", "b"),
                use("c", "Read", obj("file_path" to "/r/c.kt")), res("rc", "c"),
                use("d", "Bash", obj("command" to "ls")), res("rd", "d"),
                use("e", "Read", obj("file_path" to "/r/e.kt")), res("re", "e"),
                use("f", "Glob", obj("pattern" to "*")), res("rf", "f"),
                use("g", "Read", obj("file_path" to "/r/g.kt")),
            )
        )
        val runs = exploreRuns(items)
        assertEquals(listOf("a"), runs.keys.toList())
        assertEquals(listOf("a", "b", "c"), runs.getValue("a").map { it.id })
        assertEquals("2 files, 1 search", exploreLabel(runs.getValue("a")))
    }

    @Test
    fun runningStepNamesTheStepWaitingOnAResult() {
        val u = ChatEvent("u", "user", text = "go")
        assertEquals(
            "Running the tests\u2026",
            runningStep(
                buildTranscript(
                    listOf(
                        u,
                        use("t1", "Read", obj("file_path" to "/p/a.ts")),
                        res("r1", "t1"),
                        use("t2", "Bash", obj("command" to "npm test"))
                    )
                ),
                "/p"
            )
        )
        assertEquals(
            "Listed files",
            runningStep(buildTranscript(listOf(u, use("t1", "Bash", obj("command" to "ls")), res("r1", "t1"))), "/p")
        )
        assertEquals("", runningStep(buildTranscript(listOf(u, use("s", "mcp__agentview__set_status"))), "/p"))
    }
}
