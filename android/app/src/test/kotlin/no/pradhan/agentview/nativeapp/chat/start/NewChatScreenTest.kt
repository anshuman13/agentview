package no.pradhan.agentview.nativeapp.chat.start

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.Lifecycle
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.App
import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.NEW_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.openNew
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.finishedTurn
import no.pradhan.agentview.nativeapp.net.LiveChat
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
import org.robolectric.annotation.GraphicsMode

private const val WAIT_MS = 15_000L
private const val FOLDERS = """{"path":"/home","folders":["work"]}"""
private const val INFO = """{"provider":"claude","copies":true,"how":{"place":"project","start":"plan"}}"""

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class NewChatScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val fx = ChatFixture(
        mapOf("/api/new-chat" to INFO, "/api/folders" to FOLDERS),
        readOnly = false
    )

    @After fun close() = fx.close()

    private fun started() = fx.sent.filter { "\"new_session\"" in it }

    private fun open() {
        fx.show(finishedTurn())
        fx.hub.liveLoaded.value = true
        rule.setContent { AgentViewTheme("light") { App(fx.hub) } }
        rule.runOnUiThread { fx.hub.openNew(CWD) }
        rule.waitUntilAtLeastOneExists(hasText("In the project"), WAIT_MS)
    }

    private fun start() = rule.onNode(hasText("Start")).performClick()

    @Test fun startNeedsWordsAndOpensTheChatInItsPlace() {
        open()
        start()
        rule.waitForIdle()
        assertTrue(started().isEmpty())
        rule.onNode(hasSetTextAction()).performTextInput("Fix the late fees")
        rule.onNode(hasText("Starts")).performClick()
        rule.waitUntilAtLeastOneExists(hasText("How it starts"), WAIT_MS)
        rule.onNode(hasText("Right away")).performClick()
        rule.waitUntilDoesNotExist(hasText("How it starts"), WAIT_MS)
        start()
        rule.waitUntilAtLeastOneExists(hasText("Starting"), WAIT_MS)
        rule.waitUntil(WAIT_MS) { started().size == 1 }
        val sent = Json.parseToJsonElement(started().single()).jsonObject
        assertEquals("Fix the late fees", sent.getValue("text").jsonPrimitive.content)
        assertEquals(CWD, sent.getValue("cwd").jsonPrimitive.content)
        assertEquals("""{"start":"now"}""", sent.getValue("how").toString())
        rule.onNode(hasSetTextAction()).performTextInput("And test it")
        rule.runOnUiThread {
            val store = fx.hub.store
            store.handle(ServerMessage.Init("c2", emptyList(), 0, SessionInfo("c2", "c2", cwd = CWD), emptyList()))
            store.handle(ServerMessage.Live(listOf(LiveChat("c2", "", CWD, sessionId = "c2", provider = "claude"))))
        }
        rule.waitUntil(WAIT_MS) { fx.hub.history.value.top.route == CHAT_ROUTE }
        assertTrue(fx.hub.history.value.places.none { it.route == NEW_ROUTE })
        rule.waitUntilAtLeastOneExists(hasText("And test it"), WAIT_MS)
    }

    @Test fun anotherFolderCanBeAnyOnTheMac() {
        open()
        rule.onNode(hasText("Project")).performClick()
        rule.waitUntilAtLeastOneExists(hasText("Another folder"), WAIT_MS)
        rule.onNode(hasText("Another folder")).performClick()
        rule.waitUntilAtLeastOneExists(hasText("work"), WAIT_MS)
        rule.onNode(hasText("Use this")).performClick()
        rule.waitUntil(WAIT_MS) { fx.hub.fresh.state.value.cwd == "/home" }
    }

    @Test fun theChatWaitsForAFileYouArePicking() {
        open()
        rule.onNode(hasSetTextAction()).performTextInput("Fix the late fees")
        start()
        rule.waitUntilAtLeastOneExists(hasText("Starting"), WAIT_MS)
        rule.waitForIdle()
        rule.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        assertTrue(fx.hub.fresh.covered.value)
        rule.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        assertFalse(fx.hub.fresh.covered.value)
    }

    @Test fun aStartThatFailsKeepsTheWords() {
        open()
        rule.onNode(hasSetTextAction()).performTextInput("Fix the late fees")
        fx.cutOff()
        start()
        rule.waitUntilAtLeastOneExists(
            hasText("Not started: Mekk can’t be reached. Your words are kept."),
            WAIT_MS
        )
        // The keyboard would cover the choices.
        rule.onNode(hasSetTextAction() and hasText("Fix the late fees")).assertIsNotFocused()
    }
}
