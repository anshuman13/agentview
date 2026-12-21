package no.pradhan.agentview.nativeapp.workspace

import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.AgentUsage
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.McpTool
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.parseMessage
import no.pradhan.agentview.nativeapp.ops.McpLogin
import no.pradhan.agentview.nativeapp.ops.McpRow
import no.pradhan.agentview.nativeapp.ops.agentMeta
import no.pradhan.agentview.nativeapp.ops.agentRowMeta
import no.pradhan.agentview.nativeapp.ops.autoMergeBody
import no.pradhan.agentview.nativeapp.ops.autoMergeMeta
import no.pradhan.agentview.nativeapp.ops.autoMergeOn
import no.pradhan.agentview.nativeapp.ops.buildAgents
import no.pradhan.agentview.nativeapp.ops.checkDot
import no.pradhan.agentview.nativeapp.ops.elapsed
import no.pradhan.agentview.nativeapp.ops.ghProblem
import no.pradhan.agentview.nativeapp.ops.mcpAuthUrl
import no.pradhan.agentview.nativeapp.ops.mcpCalls
import no.pradhan.agentview.nativeapp.ops.mcpCanManage
import no.pradhan.agentview.nativeapp.ops.mcpCanUse
import no.pradhan.agentview.nativeapp.ops.mcpDot
import no.pradhan.agentview.nativeapp.ops.mcpGroupBody
import no.pradhan.agentview.nativeapp.ops.mcpLogin
import no.pradhan.agentview.nativeapp.ops.mcpMeta
import no.pradhan.agentview.nativeapp.ops.mcpNoTools
import no.pradhan.agentview.nativeapp.ops.mcpNote
import no.pradhan.agentview.nativeapp.ops.mcpSections
import no.pradhan.agentview.nativeapp.ops.mcpShortName
import no.pradhan.agentview.nativeapp.ops.mcpState
import no.pradhan.agentview.nativeapp.ops.mcpToolCount
import no.pradhan.agentview.nativeapp.ops.mcpToolGroups
import no.pradhan.agentview.nativeapp.ops.mcpToolInputs
import no.pradhan.agentview.nativeapp.ops.mcpUsage
import no.pradhan.agentview.nativeapp.ops.mergeMcp
import no.pradhan.agentview.nativeapp.ops.openConnectorsBody
import no.pradhan.agentview.nativeapp.ops.parseMcp
import no.pradhan.agentview.nativeapp.ops.parsePulls
import no.pradhan.agentview.nativeapp.ops.prGroups
import no.pradhan.agentview.nativeapp.ops.reportText
import no.pradhan.agentview.nativeapp.ops.reviewBody
import no.pradhan.agentview.nativeapp.ops.reviewLabel
import no.pradhan.agentview.nativeapp.ops.tokensText
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.Status
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.isoMillis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PagesLogicTest {
    @Test fun treeWalksExpandedFoldersAndHidesIgnored() {
        val dirs = mapOf(
            "" to parseDir(
                """[{"name":"src","dir":true},{"name":".git","dir":true,"hidden":true},{"name":"README.md"}]"""
            ),
            "src" to listOf(DirEntry("main.kt")),
        )
        val (rows, missing) = treeRows(dirs, setOf("src", "docs"), showHidden = false)
        assertEquals(listOf("src", "src/main.kt", "README.md"), rows.map { it.path })
        assertEquals(listOf(0, 1, 0), rows.map { it.depth })
        assertTrue(missing.isEmpty())
        assertEquals(listOf("src", ".git", "README.md"), treeRows(dirs, emptySet(), true).first.map { it.path })
        assertEquals(listOf(".git"), treeRows(dirs, setOf(".git"), true).second)
    }

    @Test fun fileIconsFollowNameThenExtension() {
        assertEquals(FileHue.Green, fileHue("web/package.json"))
        assertEquals(FileHue.Purple, fileHue("Hub.kt"))
        assertEquals(FileHue.Gray, fileHue("notes"))
        assertEquals(FileHue.Blue, fileHue("README.md"))
        assertEquals("readme", fileTag("README.md"))
        assertEquals("log", fileTag("CHANGELOG"))
        assertEquals(FileHue.Blue, fileHue("CHANGELOG.md"))
        assertEquals("kt", fileTag("app/Hub.kt"))
        assertEquals("git", fileTag(".gitignore"))
        assertEquals("make", fileTag("Makefile"))
        assertEquals("json", fileTag("package.json"))
        val tags = mapOf(
            "a.swift" to "swift", "a.svelte" to "svelte", "a.astro" to "astro", "a.proto" to "proto",
            "a.graphql" to "graphql", "a.plist" to "plist",
            ".env.local" to "env", "README" to "readme", "README.md" to "readme", "CHANGELOG" to "log",
            "Procfile" to "proc", "LICENSE" to "lic", "Dockerfile" to "docker",
            "a.tsx" to "tsx", "notes" to "file", "a.verylongext" to "file"
        )
        tags.forEach { (n, t) -> assertEquals(n, t, fileTag(n)) }
        assertEquals(FileHue.Gray, fileHue(".env.local"))
        assertEquals(FileHue.Yellow, fileHue("LICENSE"))
        assertEquals("This file is outside the project folder", fileError("path outside project"))
        assertEquals(FileData("a", "b"), parseFile("""{"content":"a","original":"b"}"""))
    }

    @Test fun fileDiffKeepsHeadAndTailAndFoldsUnchangedRuns() {
        val a = (1..20).joinToString("\n") { "l$it" }
        val b = a.replace("l10", "ten")
        val d = fileDiff(a, b)
        assertEquals(21, d.size)
        assertEquals(listOf(DiffLine('-', "l10"), DiffLine('+', "ten")), d.filter { it.mark != ' ' })
        val folded = changesOnly(d)
        assertEquals(DiffLine('@', "6 unchanged lines"), folded.first())
        assertEquals(DiffLine('@', "7 unchanged lines"), folded.last())
        assertEquals(10, folded.size)
        assertTrue(fileDiff("same", "same").all { it.mark == ' ' })
    }

    @Test fun pullRequestsGroupAndSplitTheirDiff() {
        val prs =
            parsePulls(
                """[{"number":1,"title":"A","mine":true,"review":"APPROVED","checks":"success",""" +
                    """"updatedAt":"2026-11-07T10:00:00Z"},{"number":2,"title":"B","reviewRequested":true}]"""
            )
        assertEquals(listOf(1, 1, 2), prGroups(prs).map { it.prs.size })
        assertEquals("Approved" to Status.Ok, reviewLabel("APPROVED"))
        val armed =
            parsePulls(
                """[{"number":3,"autoMerge":{"note":"Waiting for checks"}},{"number":4,"autoMerge":{"note":"x",""" +
                    """"error":"boom"}},{"number":5}]"""
            )
        assertEquals(listOf(true, false, false), armed.map { it.autoMergeOn })
        assertEquals(
            listOf("Waiting for checks", "Merge failed · boom"),
            armed.take(2).map { it.autoMerge!!.autoMergeMeta() }
        )
        assertEquals("""{"on":true,"method":"squash"}""", autoMergeBody(true, "squash"))
        assertNull(reviewLabel("WHATEVER"))
        assertEquals(DotState.Ok, checkDot(prs[0].checks))
        val diff = "diff --git a/x.kt b/x.kt\nindex 1..2\n--- a/x.kt\n+++ b/x.kt\n@@ -1 +1 @@\n-a\n+b\n" +
            "diff --git a/y.md b/y.md\n@@ -0,0 +1 @@\n+hi\n"
        val files = splitDiff(diff)
        assertEquals(listOf("x.kt", "y.md"), files.keys.toList())
        assertEquals("@@ -1 +1 @@\n-a\n+b\n", files["x.kt"])
        assertEquals(listOf('@', '-', '+', ' '), listOf("@@ x", "-a", "+b", " c").map { diffMark(it) })
        assertEquals(
            listOf(
                DiffLine('@', "@@ -1 +1 @@"),
                DiffLine('-', "a"),
                DiffLine('+', "b"),
                DiffLine(' ', ""),
                DiffLine(' ', "c")
            ),
            patchLines("@@ -1 +1 @@\n-a\n+b\n\n c\n\n")
        )
        assertEquals("Not signed in to GitHub", ghProblem("gh: not logged in to any hosts")?.title)
        assertEquals("""{"event":"approve","body":"ok"}""", reviewBody("approve", "ok"))
        val t = isoMillis("2026-11-07T10:00:00Z")
        assertEquals("now", agoShort(t, t + 30_000))
        assertEquals("5m", agoShort(t, t + 5 * 60_000))
        assertEquals("3h ago", agoShort(t, t + 3 * 3_600_000, " ago"))
        assertEquals("2w", agoShort(t, t + 14 * 86_400_000L))
    }

    @Test fun findingsParseAndPrompt() {
        assertNull(parseFindings("null"))
        val r = parseFindings(
            """{"repo":"/r","target":"12","at":1,"findings":[{"file":"a.kt","line":4,"summary":"Off by one",""" +
                """"failure":"x=0 crashes","verdict":"CONFIRMED"}]}"""
        )!!
        val f = r.findings.single()
        assertEquals("a.kt:4:Off by one", findingKey(f))
        assertEquals("Fix this review finding in a.kt:4: Off by one (x=0 crashes)", findingFixPrompt(f))
        assertEquals("""{"target":"12","key":"a.kt:4:Off by one"}""", dismissBody("12", f))
        assertEquals("/code-review 12", reviewPrPrompt(12))
        val m = parseMessage("""{"type":"findings","review":{"repo":"/r","target":"local","at":2,"findings":[]}}""")
        assertEquals("local", (m as ServerMessage.Findings).review.target)
    }

    @Test fun mcpMergesLiveStateAndGroups() {
        val probed =
            parseMcp(
                """[{"name":"grafana_prod","status":"connected","scope":"user","ms":40,"tools":[{"name":"q",""" +
                    """"description":"query"}]},{"name":"slack","status":"needs-auth","scope":"user"}]"""
            )
        val live =
            listOf(
                McpServer("grafana_prod", "failed", error = "boom"),
                McpServer("claude.ai Linear", "connected", type = "claudeai")
            )
        val rows = mergeMcp(probed, live)
        assertEquals(listOf("grafana_prod", "slack", "claude.ai Linear"), rows.map { it.name })
        assertEquals("user", rows[0].server.scope)
        assertEquals(1, rows[0].server.tools?.size)
        assertTrue(rows[0].live)
        assertEquals("OAuth via Claude" to BadgeTone.Quiet, mcpState(rows[1]))
        assertEquals("Failed" to BadgeTone.Failed, mcpState(rows[0]))
        val sections = mcpSections(
            rows.map {
                if (it.server.type == "claudeai") it.copy(account = "main") else it
            },
            mapOf("slack" to "personal", "hide:grafana" to "hidden")
        )
        assertEquals(listOf<String>(), sections.work.map { it.name })
        assertEquals(listOf("claude.ai Linear", "slack"), sections.personal.map { it.name })
        assertEquals(listOf("grafana_prod"), sections.hidden.map { it.name })
        val events = listOf(
            ChatEvent("t1", "tool_use", name = "mcp__grafana_prod__q"),
            ChatEvent("r1", "tool_result", toolUseId = "t1", isError = true),
            ChatEvent("t2", "tool_use", name = "mcp__grafana_prod__q"),
            ChatEvent("t3", "tool_use", name = "Read"),
        )
        assertEquals(mapOf("grafana_prod" to (2 to 1)), mcpCalls(events))
        assertEquals("40 ms · 2 calls · 1 error", mcpUsage(McpRow(probed[0]), 2 to 1))
        assertEquals("Local · Your servers · Personal", mcpMeta(rows[0], personal = true))
        assertEquals("Web · Claude.ai", mcpMeta(rows[2]))
        val ta = McpTool("a")
        val tb = McpTool("b", readOnly = true)
        assertEquals(
            listOf("Interactive tools" to listOf(ta), "Read-only tools" to listOf(tb)),
            mcpToolGroups(listOf(ta, tb))
        )
        assertEquals(listOf("Tools" to listOf(ta)), mcpToolGroups(listOf(ta)))
        val schema = { n: List<String> ->
            kotlinx.serialization.json.JsonObject(
                mapOf(
                    "properties" to kotlinx.serialization.json.JsonObject(
                        n.associateWith {
                            kotlinx.serialization.json.JsonObject(emptyMap())
                        }
                    )
                )
            )
        }
        assertNull(mcpToolInputs(null))
        assertEquals("Takes 1 input: a", mcpToolInputs(schema(listOf("a"))))
        assertEquals("Takes 2 inputs: a and b", mcpToolInputs(schema(listOf("a", "b"))))
        assertEquals("Takes 3 inputs: a, b, and c", mcpToolInputs(schema(listOf("a", "b", "c"))))
        assertEquals("Takes 5 inputs: a, b, c, and 2 more", mcpToolInputs(schema(listOf("a", "b", "c", "d", "e"))))
        assertEquals("1 tool", mcpToolCount(McpRow(probed[0])))
        assertNull(mcpToolCount(rows[1]))
        assertNull(mcpNote(rows[2]))
        assertEquals("Disabled", mcpNote(McpRow(McpServer("x", "disabled"))))
        assertEquals(
            listOf(DotState.Bad, DotState.Faint, DotState.Ok, DotState.Busy, DotState.Warn),
            listOf(
                rows[0],
                rows[1],
                rows[2],
                McpRow(McpServer("x", "pending")),
                McpRow(McpServer("x", "needs-auth"), live = true)
            ).map(::mcpDot)
        )
        assertEquals("Linear", mcpShortName("claude.ai Linear"))
        assertEquals("""{"service":"slack","group":"personal"}""", mcpGroupBody("slack", "personal"))

        assertEquals(
            McpLogin.ClaudeAi,
            mcpLogin(McpRow(McpServer("claude.ai Slack", "needs-auth", type = "claudeai"), account = "alt"))
        )
        assertEquals(McpLogin.OAuth, mcpLogin(McpRow(McpServer("grafana", "needs-auth", type = "http"))))
        assertNull(mcpLogin(rows[2]))
        assertEquals(
            """{"url":"https://claude.ai/customize/connectors","browser":"chrome"}""",
            openConnectorsBody("alt")
        )
        assertEquals(
            """{"url":"https://claude.ai/customize/connectors","browser":"firefox"}""",
            openConnectorsBody("main")
        )
        assertEquals("https://x/auth", mcpAuthUrl("""{"authUrl":"https://x/auth"}"""))
        assertNull(mcpAuthUrl("{}"))
    }

    @Test fun mcpDetailActionsMatchWeb() {
        val slack = McpServer("claude.ai Slack", "connected", type = "claudeai")
        assertTrue(mcpCanUse(McpRow(slack, live = true)))
        assertFalse(mcpCanUse(McpRow(slack)))
        assertFalse(mcpCanUse(McpRow(slack.copy(status = "failed"), live = true)))
        assertTrue(mcpCanManage(McpRow(slack)))
        assertFalse(mcpCanManage(McpRow(slack.copy(status = "needs-auth"))))
        assertFalse(mcpCanManage(McpRow(McpServer("grafana", "connected", type = "http"))))
        assertEquals("No tools reported" to null, mcpNoTools(McpRow(slack)))
        assertEquals("No tools yet" to "Connect to load them", mcpNoTools(McpRow(slack.copy(status = "needs-auth"))))
        assertEquals(
            "No tools yet" to "They load once the server connects",
            mcpNoTools(McpRow(slack.copy(status = "pending")))
        )
        val tool = parseMcp(
            """[{"name":"s","tools":[{"name":"read","readOnly":true},{"name":"drop","destructive":true}]}]"""
        )[0].tools!!
        assertTrue(tool[0].readOnly && !tool[0].destructive)
        assertTrue(tool[1].destructive && !tool[1].readOnly)
    }

    @Test fun agentsComeFromTheTranscriptWithTheirInfo() {
        val input = JsonObject(mapOf("description" to JsonPrimitive("Find bugs"), "prompt" to JsonPrimitive("look")))
        val events = listOf(
            ChatEvent("a1", "tool_use", name = "Agent", input = input, at = 1000),
            ChatEvent(
                "s1",
                "tool_use",
                name = "Read",
                input = JsonObject(mapOf("file_path" to JsonPrimitive("x.kt"))),
                parent = "a1",
                at = 2000
            ),
            ChatEvent(
                "i1",
                "agent",
                toolUseId = "a1",
                status = "running",
                subagentType = "Explore",
                startedAt = 1000,
                progress = "Reading",
                usage = AgentUsage(12_345, 3)
            ),
        )
        val a = buildAgents(events).single()
        assertEquals("Find bugs", a.description)
        assertEquals("Explore", a.type)
        assertEquals("running", a.status)
        assertEquals("Read x.kt", a.lastStep)
        assertEquals(2000, a.lastAt)
        assertEquals("running · 1 step · Reading", agentRowMeta(a))
        assertEquals("Explore · 4s · 12k tokens · 3 tool uses", agentMeta(a, 5000))
        val done = buildAgents(
            events + ChatEvent("r", "tool_result", toolUseId = "a1", text = "All good", at = 9000) +
                ChatEvent("i2", "agent", toolUseId = "a1", status = "done", endedAt = 9000)
        ).single()
        assertEquals("done", done.status)
        assertEquals("All good", reportText(done))
        assertEquals("1m 5s", elapsed(65_000))
        assertEquals("1.5k tokens", tokensText(1500))
    }

    @Test fun terminalScreenHandlesLineEditsAndColours() {
        val t = TermScreen()
        t.write("abc\r\nhello\rj")
        assertEquals(listOf("abc", "jello"), t.lines().map { it.text })
        t.write("\u001b[K\r\n\u001b[31mred\u001b[0m ok\u001b")
        t.write("[1mx\b\by")
        val lines = t.lines()
        assertEquals(listOf("abc", "j", "red oyx"), lines.map { it.text })
        assertEquals(listOf(TermRun(0, 3, 1)), lines[2].runs)
        t.write("\u001b]0;title\u0007\u001b[2J\u001b[Hnew")
        assertEquals("new", t.lines().last().text)
        t.write("\u001b[1;3Hx")
        assertEquals("nex", t.lines().last().text)
        t.reset()
        assertTrue(t.lines().isEmpty())
        assertEquals("""{"t":"i","d":"ls\r"}""", termInput("ls\r"))
        assertTrue(termGone(4404))
        assertEquals(10000L, termDelay(9))
        assertEquals("ws://localhost:7777", wsOrigin("http://localhost:7777"))
        assertEquals(listOf(TermTab("1", "zsh")), parseTerms("""[{"id":"1","name":"zsh"}]"""))
    }

    @Test fun writesAreRefusedInAReadOnlyRun() = runTest {
        val notices = mutableListOf<String>()
        var readOnly = true
        val w = Writes(TestScope(testScheduler), { readOnly }, { notices += it })
        var ran = false
        var result: Boolean? = null
        w.run("x", { ran = true }) { result = it }
        assertFalse(ran)
        assertEquals(false, result)
        assertEquals(listOf(READ_ONLY_SENT), notices)
        readOnly = false
        w.run("Could not save", { error("") }) { result = it }
        advanceUntilIdle()
        assertEquals(false, result)
        assertEquals("Could not save", notices.last())
        w.run("x", { ran = true }) { result = it }
        advanceUntilIdle()
        assertTrue(ran)
        assertEquals(true, result)
    }
}

class ReviewDiffTest {
    @Test fun revertBlockPutsBackOneChange() {
        val original = "a\nb\nc\nd\ne\n"
        val content = "a\nB\nc\nd\nE\n"
        val lines = fileDiff(original, content)
        val second = lines.first { it.mark == '+' && it.text == "E" }
        assertEquals(1, blockOf(lines, second))
        assertEquals(-1, blockOf(lines, lines.first { it.text == "c" }))
        assertEquals("a\nB\nc\nd\ne\n", revertBlock(lines, 1))
        assertEquals("a\nb\nc\nd\nE\n", revertBlock(lines, 0))
    }
}
