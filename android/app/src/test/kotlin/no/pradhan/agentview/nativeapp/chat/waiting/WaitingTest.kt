package no.pradhan.agentview.nativeapp.chat.waiting

import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.cancelUnsent
import no.pradhan.agentview.nativeapp.app.hub.drawnPrompt
import no.pradhan.agentview.nativeapp.app.hub.takeBack
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.nextView
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CountDownLatch

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WaitingTest {
    @get:Rule val rule = createComposeRule()

    private fun JsonObject.flag(k: String) = this[k]?.jsonPrimitive?.booleanOrNull == true
    private fun JsonObject.s(k: String) = this[k]?.jsonPrimitive?.contentOrNull
    private fun JsonObject.list(k: String) = getValue(k).jsonArray.map { it.jsonObject }

    private fun user(id: String, text: String = id, queued: Boolean = true) =
        ChatEvent(id, "user", text = text, queued = queued, removable = queued)

    @Test fun stripCases() {
        val names = mapOf(WaitingAction.Remove to "remove", WaitingAction.SendNow to "send_now")
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/queue-strip.json").readText()).jsonArray
        for (case in cases.map { it.jsonObject }) {
            val name = case.s("name")
            val events = case.list("messages").map {
                val e = ChatEvent(it.s("id")!!, "user", text = it.s("text")!!, queued = it.flag("queued"))
                e.copy(removable = it.flag("removable"), sending = it.flag("sending"))
            }
            val compacting = case.flag("compacting")
            val messages = waitingMessages(events, compacting = compacting)
            val held = case["held"]?.jsonObject
            val line = waitingLine(messages.size, held != null, held?.s("until"), compacting)
            assertEquals(name, case.s("line"), line)
            assertEquals(name, case.flag("folds"), waitingFolds(messages.size))
            val want = case.list("rows").map { r ->
                val actions = r.getValue("actions").jsonArray.map { it.jsonPrimitive.content }
                listOf(r.s("id"), r.s("text"), r.flag("files"), actions)
            }
            val rows = messages.map { m -> listOf(m.id, m.line, m.files.isNotEmpty(), m.actions.map(names::getValue)) }
            assertEquals(name, want, rows)
        }
    }

    @Test fun aMessageWrittenOfflineIsLastAndCanOnlyBeRemoved() {
        val shown = waitingMessages(listOf(user("a")), listOf(Queued("b", CHAT, "later", false, 0)))
        assertEquals(listOf("a", "b"), shown.map { it.id })
        assertEquals(listOf(WaitingAction.Remove), shown.last().actions)
    }

    @Test fun sendNowIsOnTheLineOfEachMessageThatCanGo() {
        val answer = CountDownLatch(1)
        val fx = ChatFixture(readOnly = false, files = {
            if (it.path == "/api/cmd") answer.await()
            null
        })
        try {
            fx.show(listOf(user("a", "one")))
            fx.hub.outbox.add(Queued("b", CHAT, "later", mac = fx.hub.origin.value))
            var session by mutableStateOf(SessionInfo(CHAT, CHAT, compacting = true))
            rule.setContent { AgentViewTheme("light") { WaitingStrip(fx.hub, CHAT, session) } }
            rule.onNodeWithText("one").assertExists()
            rule.onNodeWithContentDescription("Send now").assertDoesNotExist()
            session = session.copy(compacting = false)
            rule.onAllNodesWithContentDescription("Send now").assertCountEquals(1).onFirst().performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "\"a\"" in it } }
            rule.onNodeWithContentDescription("Send now").assertDoesNotExist()
            rule.onNodeWithContentDescription("Remove").assertDoesNotExist()
            rule.onNodeWithText("one").performClick()
            rule.onNodeWithContentDescription("Remove").assertExists()
        } finally {
            answer.countDown()
            fx.close()
        }
    }

    @Test fun aWaitingMessageIsInTheStripUntilTheAgentReadsIt() {
        val sent = drawnPrompt("b", "two", running = true, stops = false, voice = false)
        assertTrue(sent.queued)
        val first = user("a", queued = false)
        val before = nextView(ChatView.EMPTY, CHAT, listOf(first, sent), 0)
        assertEquals(listOf("a"), before.items.map { it.id })
        val after = nextView(before, CHAT, listOf(first, sent.copy(queued = false)), 0)
        assertEquals(listOf("a", "b"), after.items.map { it.id })
    }

    @Test fun removePutsTheTextInFrontOfWhatIsTypedUnlessItWasRead() {
        assertEquals("two", removed(draft = "", left = emptyList()))
        assertEquals("two\n\ntyped since", removed(draft = "typed since", left = emptyList()))
        val read = listOf(user("b", "two", queued = false).copy(alreadyRead = true))
        assertEquals("", removed(draft = "", left = read))
        assertEquals("typed since", removed(draft = "typed since", left = read))
    }

    @Test fun removeKeepsTheFilesOfBothTexts() {
        val shot = "[Image: /tmp/a.png] "
        val plan = "[File: /tmp/b.pdf] "
        assertEquals("two\n\ntyped $shot$plan", cancelled(draft = "typed $plan", text = "two $shot"))
        assertEquals("typed $shot", cancelled(draft = "typed", text = shot))
        assertEquals("two $plan", cancelled(draft = plan, text = "two"))
    }

    @Test fun removeOfAMessageThatNeverLeftThePhoneKeepsBothTexts() {
        assertEquals("later", cancelled(draft = "", text = "later"))
        assertEquals("later\n\ntyped since", cancelled(draft = "typed since", text = "later"))
    }

    // The box after Remove on a message written offline.
    private fun cancelled(draft: String, text: String): String {
        val fx = ChatFixture(readOnly = false)
        try {
            fx.show(emptyList())
            fx.hub.outbox.add(Queued("b", CHAT, text, mac = fx.hub.origin.value))
            fx.hub.setDraft(CHAT, draft)
            fx.hub.cancelUnsent("b", CHAT, text)
            assertEquals(emptyList<Queued>(), fx.hub.outbox.items.value)
            return fx.hub.draft(CHAT)
        } finally {
            fx.close()
        }
    }

    // The box after Remove on message b, when the server then shows `left` of it.
    private fun removed(draft: String, left: List<ChatEvent>): String {
        val fx = ChatFixture(readOnly = false)
        try {
            val first = user("a", queued = false)
            fx.show(listOf(first, user("b", "two")))
            fx.hub.setDraft(CHAT, draft)
            var done = false
            fx.hub.takeBack("b", CHAT, "two") { done = true }
            val session = fx.hub.store.state.value.session!!
            fx.hub.store.handle(ServerMessage.Init(CHAT, listOf(first) + left, 0, session, emptyList()))
            val end = System.currentTimeMillis() + WAIT_MS
            while (!done && System.currentTimeMillis() < end) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(10)
            }
            assertTrue(done)
            return fx.hub.draft(CHAT)
        } finally {
            fx.close()
        }
    }
}

private const val WAIT_MS = 5_000L
