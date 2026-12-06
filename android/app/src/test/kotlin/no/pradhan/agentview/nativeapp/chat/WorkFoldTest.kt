package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.Claim
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Work
import no.pradhan.agentview.nativeapp.chat.transcript.WorkTitle
import no.pradhan.agentview.nativeapp.chat.transcript.buildTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.buildView
import no.pradhan.agentview.nativeapp.chat.transcript.foldTurns
import no.pradhan.agentview.nativeapp.chat.transcript.workTitle
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.TurnTokens
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class WorkFoldTest {
    private var n = 0L
    private fun id(p: String) = "$p${++n}"
    private fun user() = ChatEvent(id("u"), "user", text = "go", at = n * 1000)
    private fun say(text: String) = ChatEvent(id("a"), "assistant", text = text, at = n * 1000)
    private fun tool(
        name: String,
        input: JsonObject = JsonObject(emptyMap())
    ) = ChatEvent(id("t"), "tool_use", name = name, input = input, at = n * 1000)
    private fun result(
        of: ChatEvent,
        err: Boolean = false,
        text: String = "ok"
    ) = ChatEvent(id("r"), "tool_result", toolUseId = of.id, text = text, isError = err, at = n * 1000)
    private fun done(
        cost: Double
    ) = ChatEvent(id("d"), "result", tokens = TurnTokens("gpt-6-luna", output = Math.round(cost * 2e6)), at = n * 1000)
    private fun path(p: String) = JsonObject(mapOf("file_path" to JsonPrimitive(p), "content" to JsonPrimitive("x")))
    private fun fold(events: List<ChatEvent>) = foldTurns(buildTranscript(events), events)
    private fun kinds(
        rows: List<FoldRow>
    ) = rows.map { r -> if (r is FoldRow.Fold) "fold" else (r as FoldRow.Row).it::class.simpleName }
    private val work = Work(12, 3, 1, 0, 120_000, 0.4)

    @Test
    fun theLastTurnGetsAFoldWithItsLatestThinkingLine() {
        val think = { t: String -> ChatEvent(id("th"), "thinking", text = t, at = n * 1000) }
        val rows = fold(listOf(user(), think("old"), say("one"), user(), think("first"), think("second")))
        assertEquals(listOf("User", "Assistant", "User", "fold"), kinds(rows))
        val f = rows[3] as FoldRow.Fold
        assertEquals("second", f.thought)
        assertTrue(f.last)
    }

    @Test
    fun aRebuiltViewFoldsLikeFoldTurnsAndKeepsSettledRows() {
        val w1 = tool("Write", path("/r/docs/plan.md"))
        val w2 = tool("Write", path("/r/docs/plan.md"))
        val events =
            listOf(
                say(
                    "hi"
                ),
                user(), w1,
                result(
                    w1
                ),
                say(
                    "a"
                ),
                done(0.1), user(), tool("Bash"), say("b"), done(0.3), user(), w2, result(w2), say("c"), done(0.6)
            )
        var view: ChatView? = null
        for (i in 1..events.size) {
            val now = events.subList(0, i)
            val next = buildView("c", now, 0L, view)
            assertEquals(fold(now), next.folds)
            view = next
        }
        val more = buildView("c", events + tool("Bash"), 0L, view)
        val head = more.folds.indexOfFirst { it is FoldRow.Row && it.it.id == events[10].id }
        (0 until head).forEach { assertTrue(more.folds[it] === view!!.folds[it]) }
    }

    @Test
    fun titleKeepsToolsAndFilesAndMovesTheRestToTheDetail() {
        assertEquals(WorkTitle("12 tools · 3 files", "", "1 agent · 2m · $0.40"), workTitle(work, false, "usd"))
        assertEquals(
            WorkTitle("18 tools · 3 files", "4 failed", "1 agent · 2m · $0.40"),
            workTitle(work.copy(tools = 18, failed = 4), false, "usd")
        )
    }

    @Test
    fun titleOmitsZeroPartsUnbilledCostAndTheRunningDuration() {
        assertEquals("2m", workTitle(work.copy(tools = 1, files = 0, agents = 0, cost = 0.0), false, "usd").detail)
        assertEquals("1 agent", workTitle(work, true, "plan").detail)
        assertEquals("2 failed", workTitle(work.copy(failed = 2), false, "usd").failed)
        assertEquals("Work", workTitle(work.copy(tools = 0, files = 0), false, "usd").text)
        assertEquals(
            WorkTitle("Session started with claude", "", ""),
            workTitle(work.copy(tools = 0, files = 0, note = "Session started with claude"), false, "usd")
        )
        assertEquals("", workTitle(work.copy(tools = 0, files = 0, failed = 2), false, "usd").text)
    }

    @Test
    fun workMovesIntoOneFoldAboveTheLastReply() {
        val u = user()
        val rows = fold(listOf(u, say("looking"), tool("Bash"), say("done")))
        assertEquals(listOf("User", "fold", "Assistant"), kinds(rows))
        assertEquals(listOf("Assistant", "Step"), (rows[1] as FoldRow.Fold).hidden.map { it::class.simpleName })
        assertEquals(listOf("User", "fold"), kinds(fold(listOf(user(), tool("Bash")))))
    }

    @Test
    fun aTurnWithNothingHiddenHasNoFold() {
        val rows = fold(listOf(user(), say("hello"), user(), tool("Bash"), say("done")))
        assertEquals(listOf("User", "Assistant", "User", "fold", "Assistant"), kinds(rows))
        assertEquals(listOf(true), rows.filterIsInstance<FoldRow.Fold>().map { it.last })
    }

    @Test
    fun blockedErrorsAndSpecAndSketchCardsStayVisible() {
        val events = listOf(
            user(),
            tool("Bash"),
            ChatEvent("b1", "blocked"),
            ChatEvent("s1", "system", text = "Hook blocked Bash", error = true),
            ChatEvent("s2", "system", text = "Compact"),
            tool("Write", path("/w/.claude/specs/a.md")),
            tool("Write", path("/w/.claude/sketches/a.html")),
            say("done"),
        )
        assertEquals(listOf("User", "Blocked", "System", "File", "File", "fold", "Assistant"), kinds(fold(events)))
    }

    @Test
    fun foldCountsToolsDistinctFilesAgentsAndFailures() {
        val bad = tool("Bash")
        val agent = tool("Agent")
        val e1 =
            tool(
                "Edit",
                JsonObject(
                    mapOf(
                        "file_path" to JsonPrimitive("/w/a.ts"),
                        "old_string" to JsonPrimitive("a"),
                        "new_string" to JsonPrimitive("b")
                    )
                )
            )
        val e2 =
            tool(
                "Edit",
                JsonObject(
                    mapOf(
                        "file_path" to JsonPrimitive("/w/b.ts"),
                        "old_string" to JsonPrimitive("a"),
                        "new_string" to JsonPrimitive("b")
                    )
                )
            )
        val refused = tool("Bash")
        val events =
            listOf(
                user(), bad,
                result(
                    bad,
                    true,
                    "boom"
                ),
                agent, e1,
                result(
                    e1
                ),
                e2,
                result(
                    e2
                ),
                refused,
                result(
                    refused,
                    true,
                    "The user doesn't want to proceed"
                ),
                say("ok"), done(0.3), user(), say("hi"), done(0.5)
            )
        val first = fold(events).filterIsInstance<FoldRow.Fold>().first()
        assertEquals(
            Work(5, 2, 1, 1, events.first { it.kind == "result" }.at - events[0].at, 0.3, add = 2, del = 2),
            first.work
        )
    }

    @Test
    fun eachTurnIsPricedFromItsOwnResults() {
        val events =
            listOf(user(), tool("Bash"), say("ok"), done(0.5), user(), tool("Bash"), say("hi"), done(0.25), done(0.05))
        val costs = fold(events).filterIsInstance<FoldRow.Fold>().map { it.work.cost }
        assertEquals(0.5, costs[0], 1e-9)
        assertEquals(0.3, costs[1], 1e-9)
    }

    @Test
    fun claimsAreTheClaimLinesOfWikiResultsOncePerIdWithTheirPage() {
        val text = listOf(
            "- page [p1] Notes (Work, live)",
            "- [c1] (2026-11-01, live) Uses bun (on Notes / Tools)",
            "- [c2] (undated, proposed) Prefers (short) replies"
        ).joinToString("\n")
        val search = tool("mcp__agentview__wiki_search")
        val page = tool("mcp__agentview__wiki_page")
        val events =
            listOf(
                user(),
                search,
                result(search, text = text),
                page,
                result(page, text = "# Notes\n- [c1] (2026-11-01, live) Uses bun (on Notes / Tools)"),
                say("ok")
            )
        assertEquals(
            listOf(Claim("c1", "Uses bun", "Notes / Tools"), Claim("c2", "Prefers (short) replies", "")),
            fold(events).filterIsInstance<FoldRow.Fold>().first().claims
        )
    }

    @Test
    fun noClaimsForNoMatchAnErrorOrAnotherTool() {
        val none = tool("mcp__agentview__wiki_search")
        val bad = tool("mcp__agentview__wiki_page")
        val other = tool("Bash")
        val text = "- [c1] (undated, live) Uses bun"
        val events =
            listOf(
                user(),
                none,
                result(none, text = "Nothing matches."),
                bad,
                result(bad, true, text),
                other,
                result(other, text = text),
                say("ok")
            )
        assertEquals(emptyList<Claim>(), fold(events).filterIsInstance<FoldRow.Fold>().first().claims)
    }

    @Test
    fun theServersEventsForAMemoryWriteFoldIntoRemembered() {
        val events = protocolJson.decodeFromString<List<ChatEvent>>(
            File("../../shared/fixtures/remembered-history.json").readText()
        )
        assertEquals(
            listOf("/Users/x/.claude-alt/projects/-Users-x-repo/memory/prefs.md"),
            fold(events).filterIsInstance<FoldRow.Fold>().single().remembered
        )
    }
}
