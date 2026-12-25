package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.Events
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class FollowNewestTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture()

    @After fun close() = fx.close()

    @Test fun theWorkingLineThatComesAfterYourMessageIsInView() {
        val e = Events()
        val before = (1..12).flatMap { listOf(e.user("Question $it"), e.say("Answer $it")) }
        val sent = e.user("One more").copy(sending = true)
        fx.show(before)
        var events by mutableStateOf(before)
        var running by mutableStateOf(false)
        rule.setContent {
            AgentViewTheme("light") {
                val view = remember(events) { buildView(CHAT, events, 0L, null) }
                val finds = remember { ChatFinds(null, null, mutableStateOf(null)) }
                Transcript(
                    fx.hub, view, 0, true, CHAT, CWD, running, false, {}, {}, {}, finds, Modifier.height(400.dp)
                )
            }
        }
        rule.waitForIdle()
        events = before + sent
        rule.waitForIdle()
        running = true
        rule.waitForIdle()
        rule.onNodeWithText("Working").assertIsDisplayed()
        rule.onNodeWithContentDescription("Jump to latest", substring = true).assertDoesNotExist()
    }
}
