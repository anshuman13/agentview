package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.SAVED_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.chatPlace
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.ChatLoading
import no.pradhan.agentview.nativeapp.chat.finishedTurn
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private const val WAIT_MS = 10_000L
private const val DAY_MS = 86_400_000L

// Work of an earlier answer, which the phone does not hold, opened without a connection and again with one.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class OlderWorkTest {
    @get:Rule val rule = createComposeRule()

    private val yesterday = System.currentTimeMillis() - DAY_MS
    private val agent = """{"row":{"id":"old","kind":"agent","title":"Read the price rules","state":"done",
        "startedAt":$yesterday,"endedAt":${yesterday + 60_000}},"prompt":"Read all the rules","report":"There are four",
        "events":[{"kind":"assistant","id":"s","text":"I start with the winter prices","at":$yesterday,
        "parent":"old"},{"kind":"tool_use","id":"x","name":"Bash","input":{"command":"bun test",
        "description":"Ran the tests"},"at":$yesterday,"parent":"old"},{"kind":"tool_result","id":"r","toolUseId":"x",
        "text":"18 pass","at":$yesterday,"parent":"old"}]}"""
    private val fx = ChatFixture(mapOf("/api/chat/work/page" to agent), readOnly = false)
    private val hub = fx.hub

    @After fun close() = fx.close()

    // The screen takes a tap only while it is idle.
    private fun until(met: () -> Boolean) = rule.waitUntil(WAIT_MS) {
        rule.waitForIdle()
        met()
    }

    private fun waitFor(text: String) =
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    private fun retry() = rule.onNodeWithText("Retry").performClick()

    @Test fun anAgentFromYesterdayLoadsAfterRetry() {
        fx.show(finishedTurn())
        fx.down = true
        rule.setContent { AgentViewTheme("light") { PiecePage(hub, CHAT, "old") {} } }
        waitFor("This piece of work could not be loaded.")
        fx.down = false
        retry()
        waitFor("There are four")
        rule.onNodeWithText("Read all the rules").assertExists()
        rule.onNodeWithText("I start with the winter prices").assertExists()
        rule.onNodeWithText("Ran the tests").performClick()
        waitFor("18 pass")
        rule.onNodeWithText("There are four").assertDoesNotExist()
    }

    @Test fun aStepWithoutAResultRunsWhileItsAgentDoes() {
        val use = ChatEvent("x", "tool_use", name = "Bash", input = JsonObject(mapOf("command" to JsonPrimitive("ls"))))
        val done = ChatEvent("r", "tool_result", toolUseId = "x", text = "a.ts")
        fun state(events: List<ChatEvent>, runs: Boolean) = stepPage(events, "x", "/r", runs)?.page?.row?.state
        assertEquals("running", state(listOf(use), true))
        assertEquals("stopped", state(listOf(use), false))
        assertEquals("done", state(listOf(use, done), true))
    }

    @Test fun aSavedSideChatOpensAfterRetry() {
        fx.show(finishedTurn())
        hub.liveLoaded.value = true
        hub.go(hub.chatPlace(CHAT))
        fx.down = true
        hub.openSavedChat(CHAT, "side")
        rule.setContent { AgentViewTheme("light") { SavedChatPage(hub, CHAT, "side") {} } }
        waitFor("This chat could not be loaded.")
        assertEquals(SAVED_ROUTE, hub.history.value.top.route)
        fx.down = false
        fx.sent.clear()
        retry()
        until { fx.sent.any { "open_session" in it } }
        hub.store.handle(ServerMessage.Init("new", finishedTurn(), 0, SessionInfo("new", "side"), emptyList()))
        until { hub.history.value.top.route == CHAT_ROUTE }
        assertEquals(listOf(CHAT, "new"), hub.history.value.places.takeLast(2).map { it.id })
    }

    @Test fun goingBackLeavesTheChatYouCameFrom() {
        fx.show(finishedTurn())
        hub.liveLoaded.value = true
        var shows by mutableStateOf(true)
        rule.setContent { AgentViewTheme("light") { if (shows) SavedChatPage(hub, CHAT, "side") {} } }
        until { fx.sent.any { "open_session" in it } }
        shows = false
        rule.waitForIdle()
        hub.store.handle(ServerMessage.Init("new", finishedTurn(), 0, SessionInfo("new", "side"), emptyList()))
        assertEquals(CHAT, hub.store.state.value.shownId)
    }

    @Test fun anOpenChatThatDoesNotComeSaysSo() {
        hub._connected.value = false
        rule.setContent { AgentViewTheme("light") { ChatLoading(hub, CHAT, here = false) } }
        rule.onNodeWithText("Loading the chat\u2026").assertExists()
        rule.mainClock.advanceTimeBy(WAIT_MS)
        waitFor("The chat could not be loaded.")
        hub._connected.value = true
        retry()
        until { fx.sent.any { "\"view\"" in it } }
        assertTrue(rule.onAllNodesWithText("Retry").fetchSemanticsNodes().isEmpty())
    }

    @Test fun aChatOpenedOfflineIsAskedForWholeWhenYouAreBack() {
        fx.show(finishedTurn())
        assertTrue("last=7" in hub.eventsUrl("7"))
        hub._connected.value = false
        hub.open("other")
        assertFalse("last=" in hub.eventsUrl("7"))
    }
}
