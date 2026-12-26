package no.pradhan.agentview.nativeapp.chat.composer

import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import io.github.anshuman13.tilework.Rest
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.buildpage.Answering
import no.pradhan.agentview.nativeapp.chat.buildpage.AskPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.Choice
import no.pradhan.agentview.nativeapp.chat.buildpage.PagePlace
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Cards
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Missing
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Waiting
import no.pradhan.agentview.nativeapp.codex.UNDO_SECONDS
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildProblem
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

// The second press of a double press never answers the card that came up under it.
// How long Tilework holds the buttons of a new question.
internal const val REST_MS = 500L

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
        val held = { _: Int -> listOf("p1", "p2").filter { fx.hub.answers.of(it) != null } }
        allowTwice(held) { pending = pending.drop(1) }
    }

    private fun pass(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(seconds, TimeUnit.SECONDS)

    private fun after(seconds: Long) {
        pass(seconds)
        rule.waitForIdle()
    }

    @Test fun anAnswerGoesOutOnceItsUndoIsOver() {
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(permission("p1")), "default", fx.hub) } }
        val rested = { rule.mainClock.advanceTimeBy(REST_MS * 2) }
        rested()
        rule.onNodeWithText("Allow").performClick()
        rule.onNodeWithText("Allowed: Run it?").assertExists()
        rested()
        rule.onNodeWithText("Undo").performClick()
        after(UNDO_SECONDS * 2L)
        assertEquals(emptyList<String>(), fx.sent)
        rested()
        rule.onNodeWithText("Deny").performClick()
        after(UNDO_SECONDS - 1L)
        assertEquals(emptyList<String>(), fx.sent)
        after(1)
        rule.waitUntil { fx.sent.isNotEmpty() }
        assertTrue("\"allow\":false" in fx.sent.single())
    }

    // It shows no screen, and waitForIdle waits a second for one.
    @Test fun whatFollowsAnAnswerWaitsForIt() {
        fx.hub.permission(permission("p1"), true, chat = CHAT)
        fx.hub.post("{}", CHAT)
        rule.waitUntil(5_000) {
            pass(0)
            fx.sent.size == 2
        }
        assertTrue("p1" in fx.sent.first())
        fx.hub.permission(permission("p2"), true, chat = CHAT)
        fx.hub.closeChat(CHAT)
        assertNull(fx.hub.answers.of("p2"))
        pass(UNDO_SECONDS * 2L)
        assertTrue(fx.sent.none { "p2" in it })
    }

    @Test fun theCardsOfABuildHaveUndoToo() {
        val again = "Build the rest"
        val missing = listOf("a", "b").map { Missing(it, "Not built", "", out = true, again = again, feature = it) }
        val all = Waiting(emptyList(), missing, listOf(BuildProblem("p", texts = listOf("It is cut off"))))
        val page = BuildPage(fx.hub, CHAT, PagePlace())
        rule.setContent { AgentViewTheme("light") { Cards(page, EngineBuild("r1"), all) } }
        val press = { label: String ->
            rule.mainClock.advanceTimeBy(REST_MS * 2)
            rule.onNodeWithText(label).performClick()
            rule.waitForIdle()
        }
        press("Leave it out")
        rule.onNodeWithText("Answered: Leave it out").assertExists()
        // It takes all that was not built, so what comes next is the problem.
        press(again)
        press("Leave it")
        rule.onNodeWithText("Answered: Leave it").assertExists()
        rule.onNodeWithText("Not built").assertDoesNotExist()
        rule.mainClock.advanceTimeBy(REST_MS * 2)
        rule.onAllNodesWithText("Undo")[1].performClick()
        rule.onNodeWithText(again).assertExists()
    }

    @Test fun aSecondPressDoesNotAnswerTheNextQuestionOfABuild() {
        val answered = mutableListOf<String>()
        var id by mutableStateOf("p1")
        val page = BuildPage(fx.hub, CHAT, PagePlace())
        rule.setContent {
            AgentViewTheme("light") {
                Rest(id) {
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
