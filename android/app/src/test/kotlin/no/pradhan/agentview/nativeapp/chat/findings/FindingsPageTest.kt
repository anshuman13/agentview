package no.pradhan.agentview.nativeapp.chat.findings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.Text
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.ConcurrentHashMap

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class FindingsPageTest {
    @get:Rule val rule = createComposeRule()
    private val answers = ConcurrentHashMap<String, String>()
    private val fx = ChatFixture(answers, readOnly = false)

    @After fun close() = fx.close()

    private fun review(vararg names: String) = names.joinToString(
        ",",
        """{"repo":"$CWD","target":"local","at":1,"done":${3 - names.size},"findings":[""",
        "]}"
    ) { """{"file":"src/$it.kt","line":1,"summary":"$it is wrong","weight":"small"}""" }

    private fun waitFor(text: String) = rule.waitUntilAtLeastOneExists(hasText(text), WAIT_MS)

    @Test fun leaveLeadsToTheNextAndFixBackToTheChat() {
        answers["/api/findings"] = review("One", "Two", "Three")
        answers["/api/findings/dismiss"] = review("Two", "Three")
        answers["/api/findings/fix"] = review("Three")
        fx.show(emptyList())
        var closed by mutableStateOf(false)
        rule.setContent {
            AgentViewTheme("light") {
                if (closed) Text("Closed") else FindingsPage(fx.hub, "c1", "local") { closed = true }
            }
        }
        waitFor("One is wrong")
        rule.onNodeWithText("Leave it").performClick()
        waitFor("Two is wrong")
        rule.onNodeWithText("Two.kt").assertExists()

        rule.onNodeWithContentDescription("All findings").performClick()
        waitFor("Three.kt \u00b7 Small")
        rule.onNodeWithText("Two is wrong").performClick()
        waitFor("Fix it")
        rule.onNodeWithText("Fix it").performClick()
        waitFor("Closed")
        assertTrue(fx.hub.link.value?.transcript == true)
        assertEquals("c1", fx.hub.link.value?.chat)
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
