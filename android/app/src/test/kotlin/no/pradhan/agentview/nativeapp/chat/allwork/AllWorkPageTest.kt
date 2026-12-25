package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import no.pradhan.agentview.nativeapp.app.PIECE_ROUTE
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private const val WAIT_MS = 10_000L

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AllWorkPageTest {
    @get:Rule val rule = createComposeRule()

    private val rows = """[
        {"id":"d","kind":"command","title":"Check the types","state":"done","startedAt":1,"endedAt":2},
        {"id":"t","kind":"command","title":"Watch the tests","state":"running","startedAt":1,"stop":true}
    ]"""
    private val page = """{"row":{"id":"d","kind":"command","title":"Check the types","state":"done","startedAt":1,
        "endedAt":60001},"command":"tsc","text":"No errors"}"""
    private val fx = ChatFixture(mapOf("/api/chat/work" to rows, "/api/chat/work/page" to page), readOnly = false)

    @After fun close() = fx.close()

    private fun waitFor(text: String) =
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    @Test fun aCommandLeftRunningShowsWithStop() {
        rule.setContent { AgentViewTheme("light") { AllWorkPage(fx.hub, CHAT) {} } }
        waitFor("Watch the tests")
        rule.onNodeWithText("Working").assertExists()
        rule.onNodeWithContentDescription("Stop Watch the tests").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertTrue(fx.sent.single().contains("stop_task"))
        rule.onNodeWithText("Check the types").performClick()
        assertEquals(PIECE_ROUTE to "d", fx.hub.history.value.top.let { it.route to it.id })
    }

    @Test fun aCommandOpensWithWhatItPrinted() {
        rule.setContent { AgentViewTheme("light") { PiecePage(fx.hub, CHAT, "d") {} } }
        waitFor("Done in 1m")
        rule.onNodeWithText("No errors").assertExists()
    }
}
