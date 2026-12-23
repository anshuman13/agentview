package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.transcript.buildView
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RunningCommandsTest {
    @get:Rule val rule = createComposeRule()

    @Test fun commandsNeitherShowNorCount() {
        val session = protocolJson.decodeFromString<SessionInfo>(
            """{"id":"$CHAT","shells":[{"toolUseId":"t","label":"Watch the tests","startedAt":1}]}"""
        )
        val live = LiveChat(CHAT)
        val view = buildView(CHAT, emptyList(), 0, null)
        val fx = ChatFixture()
        var here: String? = null
        try {
            rule.setContent {
                AgentViewTheme("light") {
                    val work = rememberRunningWork(fx.hub, live, session, view)
                    here = work.here
                    RunningSheet(fx.hub, live, session, emptyList(), work, ChatPanels()) {}
                }
            }
            rule.onNodeWithText("Nothing is running").assertExists()
            rule.onNodeWithText("Commands").assertDoesNotExist()
            rule.onNodeWithText("Watch the tests").assertDoesNotExist()
            assertEquals("", here)
        } finally {
            fx.close()
        }
    }
}
