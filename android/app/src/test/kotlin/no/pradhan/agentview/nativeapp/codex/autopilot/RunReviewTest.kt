package no.pradhan.agentview.nativeapp.codex.autopilot

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// Approve pushes a coding job, so it is offered only once every change of it can be read here.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class RunReviewTest {
    @get:Rule val rule = createComposeRule()
    private var fx: ChatFixture? = null

    @After fun close() { fx?.close() }

    private fun show(diff: String?) {
        val on = ChatFixture(diff?.let { mapOf("/api/runs/diff" to it) }.orEmpty(), readOnly = false).also { fx = it }
        val run = ChatRun("r1", "job", title = "Prices", chatId = CHAT, state = "paused", branch = "jobs/prices")
        rule.setContent {
            AgentViewTheme { Column(Modifier.verticalScroll(rememberScrollState())) { RunReview(on.hub, run) } }
        }
    }

    private fun waitFor(text: String) =
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    @Test fun aJobWithAFileThatCantBeShownNamesItAndHasNoApprove() {
        val small = (1..4).joinToString(",") { """{"path":"src/a$it.txt","additions":1}""" }
        val large = """{"path":"data/prices.csv","additions":48000}"""
        show("""{"files":[$small,$large],"diff":"","hidden":["data/prices.csv"]}""")
        waitFor("The phone can\u2019t show prices.csv")
        rule.onNodeWithText("prices.csv").assertIsDisplayed()
        rule.onAllNodesWithText("Approve").assertCountEquals(0)
    }

    @Test fun aJobThatCanBeReadHasApprove() {
        show("""{"files":[{"path":"a.txt","additions":1}],"diff":""}""")
        waitFor("a.txt")
        rule.onNodeWithText("Approve").assertIsDisplayed().performClick()
        waitFor("Push jobs/prices and open a PR?")
    }

    @Test fun aJobWhoseChangesDidNotLoadCantBeApproved() {
        show(null)
        waitFor("Could not load the diff")
        rule.onNodeWithText("Approve").performClick()
        rule.onAllNodesWithText("Push jobs/prices and open a PR?").assertCountEquals(0)
    }

    private companion object { const val WAIT_MS = 10_000L }
}
