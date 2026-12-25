package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.buildpage.Answering
import no.pradhan.agentview.nativeapp.chat.buildpage.AskPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.Choice
import no.pradhan.agentview.nativeapp.chat.buildpage.PagePlace
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.REST_MS
import no.pradhan.agentview.nativeapp.ui.Rests
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// The second press of a double press never answers the card that came up under it.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class PendingRestsTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(readOnly = false)

    @After fun close() = fx.close()

    private fun permission(id: String) =
        Pending.Permission(
            id,
            "Bash",
            "Run it?",
            "",
            JsonObject(emptyMap()),
            canAlwaysAllow = false,
            confirmFirst = false
        )

    // A press where Allow stood before, whatever is there now.
    private fun allowTwice(answered: (count: Int) -> List<String>, next: () -> Unit) {
        rule.mainClock.advanceTimeBy(REST_MS * 2)
        val at = rule.onAllNodesWithText("Allow").onFirst().fetchSemanticsNode().boundsInRoot.center
        val press = {
            rule.onRoot().performTouchInput { click(at) }
            rule.waitForIdle()
        }
        press()
        assertEquals(listOf("p1"), answered(1))
        next()
        rule.waitForIdle()
        press()
        assertEquals(listOf("p1"), answered(1))
        rule.mainClock.advanceTimeBy(REST_MS * 2)
        press()
        assertEquals(listOf("p1", "p2"), answered(2))
    }

    @Test fun aSecondPressDoesNotAnswerTheNextRequest() {
        var pending by mutableStateOf<List<Pending>>(listOf(permission("p1"), permission("p2")))
        rule.setContent { AgentViewTheme("light") { PendingList(pending, "default", fx.hub) } }
        val ids = Regex("\"id\":\"(p\\d)\"")
        val sent = { count: Int ->
            rule.waitUntil { fx.sent.size >= count }
            fx.sent.mapNotNull { ids.find(it)?.groupValues?.get(1) }
        }
        allowTwice(sent) { pending = pending.drop(1) }
    }

    @Test fun aSecondPressDoesNotAnswerTheNextQuestionOfABuild() {
        val answered = mutableListOf<String>()
        var id by mutableStateOf("p1")
        val page = BuildPage(fx.hub, CHAT, PagePlace())
        rule.setContent {
            AgentViewTheme("light") {
                Rests(id) {
                    val allow = Choice("Allow") { done ->
                        answered += id
                        done(false)
                    }
                    AskPanel(
                        page,
                        id,
                        Question(1, "A task", BuildNeeds("Run it?")),
                        Answering(listOf(allow)) { _, _ -> },
                        null,
                        null
                    )
                }
            }
        }
        allowTwice({ answered.toList() }) { id = "p2" }
    }
}
