package no.pradhan.agentview.nativeapp.chat.waiting

import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.WAITING_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.app.hub.drawnPrompt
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
            assertEquals(name, case.s("next"), waitingNext(messages))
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

    @Test fun theLineNamesTheNextMessageAndSendsIt() {
        val answer = CountDownLatch(1)
        val fx = ChatFixture(readOnly = false, files = {
            if (it.path == "/api/cmd") answer.await()
            null
        })
        try {
            fx.show(listOf(user("a", "one"), user("b", "two")))
            var session by mutableStateOf(SessionInfo(CHAT, CHAT, compacting = true))
            rule.setContent { AgentViewTheme("light") { WaitingStrip(fx.hub, CHAT, session) } }
            rule.onNodeWithText("Next: one").assertExists()
            rule.onNodeWithContentDescription("Send now").assertDoesNotExist()
            session = session.copy(compacting = false)
            rule.onNodeWithText("2 waiting").assertExists()
            rule.onNodeWithContentDescription("Send now").performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "\"a\"" in it } }
            rule.onNodeWithContentDescription("Send now").assertDoesNotExist()
            rule.onNodeWithText("Next: one").performClick()
            assertEquals(Place(WAITING_ROUTE, CHAT), fx.hub.history.value.top)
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

    // The page of the waiting messages, with what the app sent and showed.
    private fun page(events: List<ChatEvent>, unsent: List<Queued> = emptyList(), test: (ChatFixture) -> Unit) {
        val fx = ChatFixture(readOnly = false)
        try {
            fx.show(events)
            fx.hub._connected.value = unsent.isEmpty()
            unsent.forEach { fx.hub.outbox.add(it.copy(mac = fx.hub.origin.value)) }
            rule.setContent { AgentViewTheme("light") { WaitingPage(fx.hub, CHAT) {} } }
            test(fx)
        } finally {
            fx.close()
        }
    }

    // Lets what the hub does on the main thread run too.
    private fun waitFor(done: () -> Boolean) = rule.waitUntil(WAIT_MS) {
        shadowOf(Looper.getMainLooper()).idle()
        done()
    }

    private fun ChatFixture.now(vararg events: ChatEvent) =
        hub.store.handle(ServerMessage.Init(CHAT, events.toList(), 0, hub.store.state.value.session!!, emptyList()))

    @Test fun allAreRemovedAtOnceAndUndoBringsThemBack() {
        val late = Queued("late", CHAT, "written offline", false, 5)
        page((0..19).map { user("m$it") }, listOf(late)) { fx ->
            var said: Undoable? = null
            val scope = CoroutineScope(Dispatchers.Unconfined)
            scope.launch { fx.hub.undoable.collect { said = it } }
            rule.onNodeWithContentDescription("Remove all").performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "unqueue_all" in it && "\"m19\"" in it } }
            assertEquals(emptyList<Queued>(), fx.hub.outbox.items.value)
            // One was read before it could be taken.
            fx.now(user("m0", queued = false).copy(alreadyRead = true))
            waitFor { said != null }
            assertEquals("20 messages removed", said?.text)
            rule.onNodeWithText("Nothing waits.").assertExists()
            said?.undo?.invoke()
            waitFor { fx.sent.any { "requeue" in it && "\"m19\"" in it && "\"m0\"" !in it } }
            assertEquals(listOf(late.id), fx.hub.outbox.items.value.map { it.id })
            scope.cancel()
        }
    }

    @Test fun aChangedMessageKeepsItsFilesAndItsPlace() {
        val shot = "[Image: /tmp/a.png]"
        page(listOf(user("a", "one $shot"), user("b", "two"))) { fx ->
            rule.onNodeWithText("one").performClick()
            rule.onNode(hasSetTextAction()).performTextReplacement("changed")
            rule.onNodeWithText("Save").performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "change_queued" in it && "changed $shot" in it } }
            fx.now(user("a", "changed $shot"), user("b", "two"))
            rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText("Save").fetchSemanticsNodes().isEmpty() }
        }
    }

    @Test fun aMessageReadWhileYouChangeItSaysSoAndTheWordsCanStillGo() {
        page(listOf(user("a", "one"))) { fx ->
            rule.onNodeWithText("one").performClick()
            rule.onNode(hasSetTextAction()).performTextReplacement("changed")
            fx.now(user("a", "one", queued = false))
            rule.onNodeWithText("The chat read this message while you changed it.").assertExists()
            rule.onNodeWithText("Send as a new message").performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "\"changed\"" in it && "change_queued" !in it } }
        }
    }

    @Test fun aMessageStillOnThePhoneIsChangedThere() {
        page(emptyList(), listOf(Queued("b", CHAT, "later", false, 1))) { fx ->
            rule.onNodeWithText("later").performClick()
            rule.onNode(hasSetTextAction()).performTextReplacement("sooner")
            rule.onNodeWithText("Save").performClick()
            waitFor { fx.hub.outbox.items.value.single().text == "sooner" }
        }
    }
}

private const val WAIT_MS = 5_000L
