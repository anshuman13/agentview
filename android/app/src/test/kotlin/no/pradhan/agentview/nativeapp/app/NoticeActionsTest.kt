package no.pradhan.agentview.nativeapp.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.permissionCmd
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException

class NoticeActionsTest {
    private class Fake(
        var open: List<Pending> = emptyList(),
        var fail: Boolean = false,
        var sendError: Exception? = null
    ) : NoticeRemote {
        val sent = mutableListOf<Pair<String, String>>()
        override suspend fun pending(chat: String): List<Pending> {
            if (fail) error("down")
            return open
        }
        override suspend fun send(chat: String, body: String) {
            sendError?.let { throw it }
            sent += chat to body
        }
    }

    private val notice = Notice(NoticeKind.Approval, "c1", "Claude needs you", "Fix")
    private fun perm(
        id: String = "p1",
        tool: String = "Bash"
    ) = Pending.Permission(id, tool, "Run", "", JsonObject(emptyMap()), true, false)
    private fun run(
        f: Fake,
        op: String,
        text: String = "",
        readOnly: Boolean = false,
        permissionId: String = "p1"
    ) = runBlocking { runNoticeAction(f, readOnly, op, "c1", text, permissionId) { "id1" } }

    @Test fun allowAndDenySendThePermissionCommand() {
        val f = Fake(listOf(perm()))
        assertEquals(ActionResult.Sent, run(f, NoticeOp.ALLOW))
        assertEquals(ActionResult.Sent, run(f, NoticeOp.DENY))
        assertEquals(listOf("c1" to permissionCmd("p1", true), "c1" to permissionCmd("p1", false)), f.sent)
    }

    @Test fun aSendThatNeverReachedTheServerSaysNotConnected() {
        val f = Fake(listOf(perm()), sendError = IOException("Socket closed"))
        val sent = run(f, NoticeOp.ALLOW)
        assertEquals(ActionResult.Failed("Not sent: Not connected, that did not reach the server", away = true), sent)
    }

    @Test fun readOnlySendsNothing() {
        val f = Fake(listOf(perm()))
        assertEquals(ActionResult.ReadOnly, run(f, NoticeOp.ALLOW, readOnly = true))
        assertEquals(ActionResult.ReadOnly, run(f, NoticeOp.REPLY, "hi", readOnly = true))
        assertTrue(f.sent.isEmpty())
    }

    @Test fun anAnsweredRequestIsNotSentAgain() {
        val f = Fake()
        assertEquals(ActionResult.Failed("Already answered"), run(f, NoticeOp.ALLOW))
        assertTrue(f.sent.isEmpty())
    }

    @Test fun theNewestOfTwoOpenRequestsIsShownAndEachIsAnsweredByItsId() {
        val f = Fake(listOf(perm("p1"), perm("p2")))
        assertEquals("p2", runBlocking { noticeAsk(f, notice) }.permissionId)
        run(f, NoticeOp.ALLOW, permissionId = "p2")
        run(f, NoticeOp.DENY, permissionId = "p1")
        assertEquals(listOf(permissionCmd("p2", true), permissionCmd("p1", false)), f.sent.map { it.second })
    }

    @Test fun aReplyToAnAnsweredQuestionIsNotSentToTheNext() {
        val f = Fake(listOf(pick("Red", "Blue")))
        assertEquals(ActionResult.Failed("Already answered"), run(f, NoticeOp.REPLY, "Red", permissionId = "q0"))
        assertTrue(f.sent.isEmpty())
    }

    @Test fun aButtonOfMordinsCallsOnlyMordin() = runBlocking {
        val hub = "http://100.64.0.3:7790"
        val called = mutableListOf<String>()
        for (path in listOf("task/done", "task/snooze", "slack/reply", "slack/skip", "gmail/accept")) {
            assertEquals(ActionResult.Sent, runCall("$hub/$path?id=1", hub, false) { called += it })
            val gone = runCall("$hub/$path?id=1", hub, false) { throw ApiError("No such task", 404) }
            assertEquals(ActionResult.Failed("Not sent: No such task"), gone)
        }
        assertEquals(5, called.size)
        assertEquals(ActionResult.ReadOnly, runCall("$hub/a", hub, true) { called += it })
        assertTrue(runCall("http://100.64.0.9:7790/a", hub, false) { called += it } is ActionResult.Failed)
        assertTrue(runCall("$hub/a", "", false) { called += it } is ActionResult.Failed)
        assertEquals(5, called.size)
    }

    private fun pick(vararg labels: String, multi: Boolean = false) = Pending.Question(
        "q1",
        listOf(
            Ask(
                "Which?",
                "",
                multi,
                labels.map {
                    AskOption(it)
                }
            )
        )
    )

    @Test fun aNewQuestionIsNotAnsweredByAnOldNotification() {
        val f = Fake(listOf(pick("Red", "Blue")))
        assertEquals(ActionResult.Failed("Already answered"), run(f, NoticeOp.ANSWER, "Blue", permissionId = "q0"))
        assertTrue(f.sent.isEmpty())
        assertEquals("q1", runBlocking { noticeAsk(f, notice) }.questionId)
    }

    @Test fun aReplyThatNamesAnOptionAnswersWithItsLabel() {
        val f = Fake(listOf(pick("Red", "Blue", "Green")))
        listOf("2", "GREEN", "7", "teal").forEach { run(f, NoticeOp.REPLY, it, permissionId = "q1") }
        assertEquals(
            listOf("Blue", "Green", "7", "teal"),
            f.sent.map {
                Regex("\"Which\\?\":\"([^\"]*)\"").find(it.second)!!.groupValues[1]
            }
        )
    }

    @Test fun aNewPermissionIsNotAnsweredByAnOldNotification() {
        val f = Fake(listOf(perm("p2")))
        assertEquals(ActionResult.Failed("Already answered"), run(f, NoticeOp.ALLOW, permissionId = "p1"))
        assertTrue(f.sent.isEmpty())
    }

    @Test fun waitingListsFiveLongestIdleFirst() {
        val live = (1..7).map {
            LiveChat(id = "c$it", title = "T$it", cwd = "/w/repo$it", pending = 1, lastActive = (100 - it).toLong())
        } + LiveChat(id = "x", pending = 0)
        val snap = waitingSnapshot(live)
        assertEquals(7, snap.total)
        assertEquals(listOf("c7", "c6", "c5", "c4", "c3"), snap.lines.map { it.chatId })
        assertEquals("T7 · repo7", snap.lines[0].text())
        assertEquals(WaitingSnapshot(), waitingSnapshot(listOf(LiveChat(id = "x"))))
        val design = LiveRun(kind = "build", state = "paused", why = "Look at the design", needsYou = true)
        assertEquals(1, waitingSnapshot(listOf(LiveChat(id = "b", run = design))).total)
    }

    @Test fun failedChatNotifiesOnceAndNotAsFinished() {
        val was = LiveChat(id = "a", title = "T", cwd = "/w/repo", running = true)
        val n = notices(listOf(was), listOf(was.copy(running = false, failed = true)))
        assertEquals(listOf(NoticeKind.Failed), n.map { it.kind })
        assertTrue(
            notices(
                listOf(was.copy(running = false, failed = true)),
                listOf(was.copy(running = false, failed = true))
            ).isEmpty()
        )
    }

    private fun edit(tool: String, vararg kv: Pair<String, String>) = Pending.Permission(
        "p1",
        tool,
        "Edit",
        "",
        JsonObject(
            kv.associate {
                it.first to JsonPrimitive(it.second)
            }
        ),
        true,
        false
    )

    @Test fun aWriteCountsEveryLineAndCapsThePreview() {
        val p = edit("Write", "file_path" to "n.txt", "content" to (1..12).joinToString("\n") { "l$it" })
        val preview = editPreview(p)!!
        assertEquals("Write n.txt +12 -0", preview.title)
        assertEquals(8, preview.detail.lines().size)
        assertEquals(null, editPreview(perm()))
    }

    private fun files(tool: String, vararg edits: Map<String, String>): Notice {
        val rows = edits.map { e -> JsonObject(e.mapValues { JsonPrimitive(it.value) }) }
        val input = if (tool == "MultiEdit") JsonObject(mapOf("edits" to JsonArray(rows))) else rows.single()
        return asked(tool, input)
    }

    private fun asked(tool: String, input: JsonObject) = runBlocking {
        noticeAsk(Fake(listOf(Pending.Permission("p1", tool, "Edit", "", input, true, false))), notice)
    }

    private fun shared(name: String): Notice {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/edit-files.json").readText()).jsonArray
        val case = cases.map { it.jsonObject }.single { it.getValue("name").jsonPrimitive.content == name }
        return asked(case.getValue("tool").jsonPrimitive.content, case.getValue("input").jsonObject)
    }

    @Test fun everyFileOfARequestIsNamedBeforeItsLines() {
        val n = shared("every file has its path, and a new and a deleted one say so")
        assertEquals("Change 3 files +2 -2", n.title)
        assertEquals("login.ts, session.ts · New, old.ts · Deleted", n.body)
        assertEquals("Fix", n.sub)
        assertEquals(
            listOf("login.ts", "session.ts · New", "old.ts · Deleted"),
            n.detail.lines().take(3)
        )
        assertEquals(
            listOf("-const ttl = 0;", "+const ttl = 1;", "+export const day = 1;", "-export const gone = 1;"),
            n.detail.lines().drop(3)
        )
        assertTrue(n.allow)
    }

    @Test fun oneFileKeepsItsTitleAndSaysNewOrDeleted() {
        val plain = shared("an edit without a kind has no mark")
        assertEquals("Edit login.ts +1 -1", plain.title)
        assertEquals("Edit: Fix", plain.body)
        assertTrue(plain.allow)
        assertEquals("Edit old.ts · Deleted +0 -1", shared("one file alone says it too").title)
        val twice = shared("edits without a path, as from an older server, are of the one path there is")
        assertEquals("MultiEdit login.ts +1 -2", twice.title)
        assertEquals(listOf("-a", "+b", "-c"), twice.detail.lines())
    }

    @Test fun aMovedFileNamesBothPlaces() {
        val n = shared("a file that moves names both places, also without a changed line")
        assertEquals("Change 2 files +0 -0", n.title)
        assertEquals("old.ts · Moved to session.ts\nlogin.ts · Deleted", n.detail)
        val one = files("Edit", mapOf("file_path" to "/r/a/x.ts", "move_path" to "/r/b/x.ts"))
        assertEquals("Edit x.ts +0 -0", one.title)
        assertEquals("a/x.ts · Moved to b/x.ts", one.detail)
    }

    @Test fun anEditOfEveryMatchSaysSoAndTheWordsTakeRoom() {
        val n = shared("an edit of every match says so")
        assertEquals("Edit login.ts · every match +1 -1", n.title)
        assertTrue(n.allow)
        fun named(all: Boolean) = asked("Edit", replacing("/r/session-storage.ts", all))
        assertTrue(named(all = false).allow)
        assertEquals("the title is cut", false, named(all = true).allow)
    }

    @Test fun ofSeveralFilesTheOneWithEveryMatchSaysSo() {
        val n = shared("of several files only the one with every match says so")
        assertEquals("Change 2 files +2 -2", n.title)
        assertEquals("login.ts · every match, session.ts", n.body)
        assertEquals(listOf("login.ts · every match", "session.ts"), n.detail.lines().take(2))
        assertTrue(n.allow)
    }

    @Test fun twoEditsOfOneFileAreStillOneFile() {
        val rows = listOf(replacing("/r/a.ts", all = false), replacing("/r/a.ts", all = true))
        val n = asked("MultiEdit", JsonObject(mapOf("edits" to JsonArray(rows))))
        assertEquals("MultiEdit a.ts · every match +2 -2", n.title)
    }

    private fun replacing(path: String, all: Boolean) = JsonObject(
        mapOf("file_path" to path, "old_string" to "a", "new_string" to "b").mapValues { JsonPrimitive(it.value) } +
            ("replace_all" to JsonPrimitive(all))
    )

    @Test fun filesWithTheSameNameShowTheirFolders() {
        val n = files("MultiEdit", mapOf("file_path" to "/r/src/a/index.ts"), mapOf("file_path" to "/r/src/b/index.ts"))
        assertEquals("a/index.ts\nb/index.ts", n.detail)
    }

    @Test fun moreFilesThanFitLeaveOutAllow() {
        fun many(count: Int, folder: String = ""): Notice {
            val edits = (1..count).map { mapOf("file_path" to "/r/$it$folder/f.ts", "kind" to "add") }
            return files("MultiEdit", *edits.toTypedArray())
        }
        assertTrue(many(8).allow)
        val n = many(11)
        assertEquals((1..7).map { "$it/f.ts · New" } + "and 4 more files", n.detail.lines())
        assertEquals(false, n.allow)
        assertEquals("p1", n.permissionId)
        assertEquals("a long path takes two rows", false, many(5, "/deep".repeat(9)).allow)
    }

    private fun ask(tool: String, vararg kv: Pair<String, String>) =
        asked(tool, JsonObject(kv.associate { it.first to JsonPrimitive(it.second) }))

    private val cut = "Open to see all of it"

    @Test fun aCommandIsShownWithAllowUnderIt() {
        val n = ask("Bash", "command" to "bun install\nbun run build", "description" to "Look around")
        assertEquals("Run a command", n.title)
        assertEquals("bun install\nbun run build", n.detail)
        assertEquals(n.detail, n.body)
        assertEquals("Fix", n.sub)
        assertTrue(n.allow)
        val open = ask("Bash", "command" to "ls", "dangerouslyDisableSandbox" to "true")
        assertEquals("ls\ndangerouslyDisableSandbox: true", open.detail)
    }

    @Test fun aLongCommandIsCutAndHasNoAllow() {
        val n = ask("Bash", "command" to (1..20).joinToString("\n") { "echo $it" })
        assertEquals((1..7).map { "echo $it" } + cut, n.detail.lines())
        assertEquals(false, n.allow)
        assertEquals("Deny still needs the request", "p1", n.permissionId)
        assertTrue(ask("Bash", "command" to (1..8).joinToString("\n") { "echo $it" }).allow)
        assertEquals(false, ask("Bash", "command" to "ls" + "\n".repeat(30) + "rm x").allow)
    }

    @Test fun oneLongLineCountsAsTheRowsItTakes() {
        val n = ask("Bash", "command" to "echo " + "a".repeat(400))
        assertEquals(listOf("echo " + "a".repeat(274) + "…", cut), n.detail.lines())
        assertEquals(false, n.allow)
        assertTrue(ask("Bash", "command" to "a".repeat(320)).allow)
        assertEquals("wide letters take two places", false, ask("Bash", "command" to "字".repeat(200)).allow)
    }

    @Test fun aCommandWithHiddenCharactersHasNoAllow() {
        for (c in listOf("ls \u202Etxt", "ls\u0008\u0008rm", "ls\u2028rm", "ls\uDB40\uDC41")) {
            val n = ask("Bash", "command" to c)
            assertEquals(false, n.allow)
            assertEquals(cut, n.detail.lines().last())
        }
    }

    @Test fun aWebRequestShowsItsAddressAndASearchItsWords() {
        val page = ask("WebFetch", "url" to "https://example.com/a?b=1", "prompt" to "Sum it up")
        assertEquals("Open a web page", page.title)
        assertEquals("https://example.com/a?b=1", page.detail)
        assertTrue(page.allow)
        val search = ask("WebSearch", "query" to "tide tables")
        assertEquals("Search the web", search.title)
        assertEquals("tide tables", search.detail)
        assertTrue(search.allow)
    }

    @Test fun anotherToolShowsItsNameAndInputs() {
        val input = mapOf("title" to JsonPrimitive("Broken link"), "labels" to JsonArray(listOf(JsonPrimitive("bug"))))
        val n = asked("mcp__tracker__create_issue", JsonObject(input + ("note" to JsonPrimitive(""))))
        assertEquals("Use a tool", n.title)
        assertEquals(
            listOf("mcp__tracker__create_issue", "title: Broken link", "labels: [\"bug\"]", "note:"),
            n.detail.lines()
        )
        assertTrue(n.allow)
        val many = ask("mcp__tracker__fill", *(1..8).map { "k$it" to "v" }.toTypedArray())
        assertEquals(cut, many.detail.lines().last())
        assertEquals(false, many.allow)
    }

    @Test fun aRequestWithNothingToShowHasNoAllow() {
        for (tool in listOf("Bash", "WebFetch", "WebSearch", "Edit", "Write", "MultiEdit")) {
            val n = ask(tool)
            assertEquals(tool, cut, n.detail)
            assertEquals(tool, false, n.allow)
            assertEquals(tool, "p1", n.permissionId)
        }
        assertEquals("mcp__tracker__list\n$cut", ask("mcp__tracker__list").detail)
        assertEquals(false, ask("mcp__tracker__list").allow)
        assertEquals(false, ask("Bash", "command" to " ", "timeout" to "5").allow)
    }

    @Test fun aRequestThatCouldNotBeReadHasNoButtons() {
        val n = runBlocking { noticeAsk(Fake(fail = true), notice) }
        assertEquals(NoticeAsk.None, n.ask)
        assertEquals(false, n.allow)
    }

    @Test fun anEditThatIsCutHasNoAllowAndKeepsItsText() {
        fun write(content: String) = ask("Write", "file_path" to "n.txt", "content" to content)
        val n = write((1..12).joinToString("\n") { "l$it" })
        assertEquals((1..8).map { "+l$it" }, n.detail.lines())
        assertEquals(false, n.allow)
        assertTrue(write((1..8).joinToString("\n") { "l$it" }).allow)
        assertEquals("a line is cut at 100", false, write("a".repeat(101)).allow)
        assertEquals("wrapped lines", false, write((1..5).joinToString("\n") { "$it".repeat(60) }).allow)
        val longName = ask("Write", "file_path" to "n".repeat(60), "content" to "a")
        assertEquals("the name is cut in the title", false, longName.allow)
    }

    @Test fun oneUnreadableEditLeavesOutAllow() {
        val good = JsonObject(mapOf("file_path" to "a.ts", "new_string" to "x").mapValues { JsonPrimitive(it.value) })
        val nameless = JsonObject(good - "file_path")
        val unchanged = JsonObject(good - "new_string")
        fun allow(vararg rows: JsonElement) =
            asked("MultiEdit", JsonObject(mapOf("edits" to JsonArray(rows.toList())))).allow
        assertTrue(allow(good))
        for (bad in listOf(JsonPrimitive("b.ts"), nameless, unchanged)) assertEquals(false, allow(good, bad))
    }
}
