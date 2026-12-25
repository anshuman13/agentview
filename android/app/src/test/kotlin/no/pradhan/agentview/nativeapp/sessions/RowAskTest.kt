package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Which chats can be answered from their row, and that an answer is only for the request the row showed.
class RowAskTest {
    private fun asks(
        tool: String,
        id: String = "p1",
        fields: JsonObjectBuilder.() -> Unit = {},
        input: JsonObjectBuilder.() -> Unit
    ) = LiveChat(
        "c",
        pending = 1,
        request = buildJsonObject {
            put("kind", "permission")
            put("id", id)
            put("toolName", tool)
            put("title", "Run the tests?")
            putJsonObject("input", input)
            fields()
        }
    )

    private val tests = asks("Bash") {
        put("command", "bun run test")
        put("description", "Run the tests?")
    }

    @Test fun aPlainPermissionShowsAllOfWhatItRuns() {
        assertEquals(RowAsk("c", "p1", "Run the tests?", "bun run test"), tests.rowAsk(false))
        val loose = asks("Bash", fields = { put("detail", "Outside the project") }) {
            put("command", "ls /")
            put("dangerouslyDisableSandbox", true)
        }
        assertEquals("Outside the project\nls /\ndangerouslyDisableSandbox: true", loose.rowAsk(false)?.subject)
        val edit = asks("Edit") {
            put("file_path", "/w/shop/a.kt")
            put("old_string", "a")
            put("new_string", "b\nc")
        }
        assertEquals("Edit a.kt +2 -1\n-a\n+b\n+c", edit.rowAsk(false)?.subject)
        val page = asks("WebFetch") { put("url", "https://example.com") }
        assertEquals("url: https://example.com", page.rowAsk(false)?.subject)
    }

    @Test fun everythingElseOpensTheChat() {
        assertNull(tests.rowAsk(readOnly = true))
        assertNull(LiveChat("c", pending = 1).rowAsk(false))
        assertNull(asks("ExitPlanMode") { put("plan", "Do it") }.rowAsk(false))
        val question = buildJsonObject {
            put("kind", "question")
            put("id", "q1")
            putJsonArray("questions") {}
        }
        assertNull(LiveChat("c", pending = 1, request = question).rowAsk(false))
    }

    @Test fun whatDoesNotShowInFullOrCantBeUndoneIsOpened() {
        val delete = asks("Bash", fields = { put("confirmFirst", true) }) { put("command", "rm -r old") }
        assertEquals(RowAsk("c", "p1", "Run the tests?", "rm -r old", allow = false), delete.rowAsk(false))
        val edit = asks("Edit") {
            put("file_path", "/w/shop/a.kt")
            put("old_string", "a")
            put("new_string", (1..30).joinToString("\n"))
        }
        val lines = asks("Bash") { put("command", "a\nb\nc\nd\ne") }
        assertEquals("a\nb\nc\nd…", lines.rowAsk(false)?.subject)
        val long = asks("Bash") { put("command", "x".repeat(400)) }
        for (chat in listOf(edit, lines, long)) {
            val ask = chat.rowAsk(false)!!
            assertFalse(ask.allow)
            assertTrue(ask.subject.endsWith("…"))
        }
    }

    @Test fun aWaitingDesignSaysSoAndNotWhatWasDrawn() {
        val run = LiveRun("r", "build", "paused", why = "Look at the design", needsYou = true, line = "Drew it")
        val chat = LiveChat("c", run = run)
        assertEquals(ChatState.Needs to "Look at the design", chat.needsState() to chat.askText())
        assertEquals("Drew it", chat.copy(run = run.copy(why = "Needs you: a task is blocked")).askText())
    }

    @Test fun aLateTapAnswersNothing() {
        val ask = tests.rowAsk(false)!!
        assertTrue(stillAsks(listOf(tests), ask))
        assertFalse(stillAsks(listOf(asks("Bash", "p2") { put("command", "rm -r /") }), ask))
        assertFalse(stillAsks(listOf(LiveChat("c")), ask))
        assertFalse(stillAsks(listOf(tests.copy(id = "other")), ask))
        assertFalse(stillAsks(emptyList(), ask))
    }
}
