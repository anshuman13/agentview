package no.pradhan.agentview.nativeapp.chat

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import no.pradhan.agentview.nativeapp.app.App
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The Back button and the Back gesture in the whole app; ChatBackTest has the rule for every way in.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatBackScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]"), readOnly = false)

    @After fun close() = fx.close()

    private fun start() {
        fx.show(finishedTurn())
        rule.setContent { AgentViewTheme("light") { App(fx.hub) } }
        waitForTab("Mordin")
    }

    private fun waitForTab(label: String) =
        rule.waitUntilAtLeastOneExists(hasText(label) and isSelected(), WAIT_MS)

    private fun openChat(link: DeepLink) {
        fx.hub.link.value = link
        rule.waitUntilAtLeastOneExists(hasSetTextAction(), WAIT_MS)
        rule.waitUntilDoesNotExist(hasText("Sessions"), WAIT_MS)
    }

    @Test fun backGoesToThePageAndTheHalfTypedMessageStays() {
        start()
        openChat(DeepLink(chat = CHAT))
        rule.onNode(hasSetTextAction()).performTextInput("Half a sentence")
        rule.onNodeWithContentDescription("Back").performClick()
        waitForTab("Mordin")
        openChat(DeepLink(chat = CHAT))
        rule.waitUntilAtLeastOneExists(hasText("Half a sentence"), WAIT_MS)
    }

    @Test fun backFromANotificationsChatGoesToSessions() {
        start()
        openChat(DeepLink(chat = CHAT, outside = true))
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitForTab("Sessions")
    }

    private fun waitForView(name: String) =
        rule.waitUntilAtLeastOneExists(hasContentDescription(name) and isSelected(), WAIT_MS)

    @Test fun backFromABuildsTranscriptGoesToItsTasksFirst() {
        start()
        val run = ChatRun("r", kind = "build", chatId = CHAT, spec = "a.md", phase = "task")
        fx.hub.store.handle(ServerMessage.Runs(listOf(run)))
        openChat(DeepLink(chat = CHAT, outside = true))
        waitForView("Tasks")
        rule.onNodeWithContentDescription("Transcript").performClick()
        waitForView("Transcript")
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitForView("Tasks")
        rule.onNodeWithContentDescription("Transcript").performClick()
        waitForView("Transcript")
        rule.onNodeWithContentDescription("Back").performClick()
        waitForView("Tasks")
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitForTab("Sessions")
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
