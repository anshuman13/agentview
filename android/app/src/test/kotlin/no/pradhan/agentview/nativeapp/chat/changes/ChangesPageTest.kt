package no.pradhan.agentview.nativeapp.chat.changes

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ReviewFile
import no.pradhan.agentview.nativeapp.net.ReviewHunk
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChangesPageTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]"), readOnly = false)

    @After fun close() = fx.close()

    @Test fun eachAnswerLeadsToTheNextChangeFromTheOneYouStoppedAt() {
        val open = ReviewHunk(1, listOf("a"), listOf("b"))
        val hunks = listOf(open.copy(name = "One", state = "kept"), open.copy(name = "Two"), open.copy(name = "Three"))
        val files = listOf(ReviewFile("src/a.ts", hunks))
        fx.show(listOf(ChatEvent("r1", "review", files = files)))
        rule.setContent { AgentViewTheme("light") { ChangesPage(fx.hub, "c1", "r1") {} } }
        rule.waitUntilAtLeastOneExists(hasText("2 of 3"), WAIT_MS)
        rule.onNodeWithText("Two").assertExists()
        rule.onNodeWithText("Undo it").performClick()
        rule.waitUntilAtLeastOneExists(hasText("3 of 3"), WAIT_MS)
        assertEquals(
            """{"type":"review","id":"r1","action":"undo","file":"src/a.ts","hunk":1}""",
            fx.sent.single { "review" in it }
        )
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
