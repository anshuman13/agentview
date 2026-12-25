package no.pradhan.agentview.nativeapp.chat

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// A request stands in the place of the empty message box, and the header says so.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatAskScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]"), readOnly = false)

    @After fun close() = fx.close()

    private val request = Pending.Permission(
        "p1",
        "Bash",
        "Can it run this command?",
        "",
        JsonObject(mapOf("command" to JsonPrimitive("bun add text-sender"))),
        canAlwaysAllow = true,
        confirmFirst = false
    )

    private fun show() = rule.setContent { AgentViewTheme("light") { ChatScreen(fx.hub, {}) } }

    @Test fun theBoxMakesRoomForARequest() {
        fx.show(finishedTurn())
        show()
        rule.waitUntilAtLeastOneExists(hasSetTextAction(), WAIT_MS)
        fx.hub.store.handle(ServerMessage.PendingAdded(request))
        rule.waitUntilDoesNotExist(hasSetTextAction(), WAIT_MS)
        rule.onNodeWithText("Needs you \u00b7 repo").assertExists()
    }

    @Test fun aHalfTypedMessageStaysBesideARequest() {
        fx.hub.setDraft(CHAT, "Half a sentence")
        fx.show(finishedTurn(), pending = listOf(request))
        show()
        rule.waitUntilAtLeastOneExists(hasText("Half a sentence") and hasSetTextAction(), WAIT_MS)
        rule.onNodeWithText("Allow").assertExists()
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
