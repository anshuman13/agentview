package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.ChatScreen
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ReviewFile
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
class UndoneScreenTest {
    @get:Rule val rule = createComposeRule()
    private val changed = "/api/review/changed" to """{"files":["a.ts"]}"""
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]", changed), readOnly = false)

    @After fun close() = fx.close()

    @Test fun aFileChangedSinceIsNamedBeforeItIsWrittenOver() {
        val files = listOf(ReviewFile("a.ts", created = true, state = "undone"))
        val now = System.currentTimeMillis()
        fx.show(
            listOf(
                ChatEvent("u1", "user", "Prices"),
                ChatEvent("r1", "review", files = files, result = "Undid 1", undoneAt = now, at = now)
            )
        )
        rule.setContent { AgentViewTheme("light") { ChatScreen(fx.hub) } }
        rule.waitUntilAtLeastOneExists(hasText("You undid 1 change"), WAIT_MS)
        rule.onNodeWithText("Bring back").performClick()
        rule.waitUntilAtLeastOneExists(hasText("a.ts"), WAIT_MS)
        assertEquals(emptyList<String>(), fx.sent.filter { "bring_back" in it })
        rule.onAllNodesWithText("Bring back").onLast().performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.any { "bring_back" in it } }
        assertEquals(
            """{"type":"bring_back","id":"r1","over":["a.ts"]}""",
            fx.sent.single { "bring_back" in it }
        )
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
