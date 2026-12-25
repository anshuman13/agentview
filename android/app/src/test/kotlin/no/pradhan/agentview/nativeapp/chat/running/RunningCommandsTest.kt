package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.transcript.buildView
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.needsState
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@Serializable
private data class CommandLine(val id: String, val title: String, val line: String, val time: String, val stop: Boolean)

@Serializable
private data class CommandCase(
    val name: String,
    val now: Long,
    val chat: LiveChat,
    val shells: List<BackgroundShell>,
    val counts: String,
    val rows: List<CommandLine>,
    val state: String
)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RunningCommandsTest {
    @get:Rule val rule = createComposeRule()

    @Test fun aBackgroundCommandReadsAsOnTheDesktop() {
        val file = Json.parseToJsonElement(File("../../shared/fixtures/agent-rows.json").readText()).jsonObject
        for (c in protocolJson.decodeFromJsonElement<List<CommandCase>>(file.getValue("commands"))) {
            val work = runningWork(RunningFacts(c.chat, shells = c.shells))
            val rows = work.commands.map { CommandLine(it.id, it.title, it.line, workTime(c.now - it.startedAt), true) }
            assertEquals(c.name, c.rows, rows)
            assertEquals(c.name, c.counts, work.here)
            assertEquals(c.name, c.state, c.chat.needsState()?.name?.lowercase())
        }
    }

    @Test fun aCommandShowsWithStop() {
        val session = protocolJson.decodeFromString<SessionInfo>(
            """{"id":"$CHAT","shells":[{"toolUseId":"t","label":"Watch the tests","startedAt":1}]}"""
        )
        val live = LiveChat(CHAT)
        val view = buildView(CHAT, emptyList(), 0, null)
        val fx = ChatFixture()
        try {
            rule.setContent {
                AgentViewTheme("light") {
                    val work = rememberRunningWork(fx.hub, live, session, view)
                    RunningSheet(fx.hub, live, session, emptyList(), work, ChatPanels()) {}
                }
            }
            rule.onNodeWithText("Commands").assertExists()
            rule.onNodeWithText("Watch the tests").assertExists()
            rule.onNodeWithContentDescription("Stop Watch the tests").assertExists()
        } finally {
            fx.close()
        }
    }
}
