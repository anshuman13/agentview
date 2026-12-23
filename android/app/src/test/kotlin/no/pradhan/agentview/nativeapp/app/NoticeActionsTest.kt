package no.pradhan.agentview.nativeapp.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.LiveChat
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
        assertEquals(ActionResult.Failed("Not sent: Not connected, that did not reach the server"), sent)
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
        run(f, NoticeOp.REPLY, "2")
        run(f, NoticeOp.REPLY, "GREEN")
        run(f, NoticeOp.REPLY, "7")
        run(f, NoticeOp.REPLY, "teal")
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
        assertEquals("the running notification names no files", "", runningAsk(n))
    }

    @Test fun oneFileKeepsItsTitleAndSaysNewOrDeleted() {
        val plain = shared("an edit without a kind has no mark")
        assertEquals("Edit login.ts +1 -1", plain.title)
        assertEquals("Edit: Fix", plain.body)
        assertEquals("p1", runningAsk(plain))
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

    @Test fun filesWithTheSameNameShowTheirFolders() {
        val n = files("MultiEdit", mapOf("file_path" to "/r/src/a/index.ts"), mapOf("file_path" to "/r/src/b/index.ts"))
        assertEquals("a/index.ts\nb/index.ts", n.detail)
    }

    @Test fun moreFilesThanFitLeaveOutAllow() {
        fun many(count: Int, folder: String = "") =
            files("MultiEdit", *(1..count).map { mapOf("file_path" to "/r/$it$folder/f.ts") }.toTypedArray())
        assertTrue(many(8).allow)
        val n = many(11)
        assertEquals((1..7).map { "$it/f.ts" } + "and 4 more files", n.detail.lines())
        assertEquals(false, n.allow)
        assertEquals("p1", n.permissionId)
        assertEquals("a long path takes two rows", false, many(5, "/deep".repeat(9)).allow)
    }
}
