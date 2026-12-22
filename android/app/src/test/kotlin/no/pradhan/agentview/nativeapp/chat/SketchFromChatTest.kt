package no.pradhan.agentview.nativeapp.chat

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performFirstLinkClick
import androidx.compose.ui.test.performScrollToNode
import no.pradhan.agentview.nativeapp.app.App
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.chat.transcript.OPEN_TOOL
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SKETCH = ".agentview/sketches/login.html"

// The Phone and Desktop chips of an opened sketch: the plain file view has none.
private const val PREVIEW = "Desktop"

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class SketchFromChatTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val fx = ChatFixture()

    @After fun close() = fx.close()

    // The step or reply that names the sketch sits between two long turns, so the chat is read somewhere in its middle.
    private fun show(sketch: Events.() -> List<ChatEvent>) {
        val e = Events()
        fun turn(n: Int): List<ChatEvent> {
            val answer = List(40) { "Line $it of answer $n" }.joinToString("\n\n")
            return listOf(e.user("Question $n"), e.say(answer))
        }
        fx.show(turn(1) + e.user("Draw the login page") + e.sketch() + turn(2))
        rule.setContent { AgentViewTheme("light") { App(fx.hub) } }
        fx.hub.link.value = DeepLink(view = "agents")
        rule.waitUntilAtLeastOneExists(hasText("Line 39 of answer 2"), WAIT_MS)
    }

    private fun scrollTo(what: SemanticsMatcher) =
        rule.onNode(hasScrollToIndexAction()).performScrollToNode(what)

    private fun top() = rule.onNodeWithText("Draw the login page").fetchSemanticsNode().positionInRoot.y

    // The reply under the prompt is laid out a moment after the list has scrolled there.
    private fun tapPath(path: String) {
        rule.waitUntilAtLeastOneExists(hasText(path), WAIT_MS)
        rule.onNodeWithText(path).performFirstLinkClick()
    }

    private fun opensAndComesBack(tap: () -> Unit) {
        val before = top()
        tap()
        rule.waitUntilAtLeastOneExists(hasText(PREVIEW), WAIT_MS)
        rule.onNodeWithText("login").assertExists()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitUntilDoesNotExist(hasText(PREVIEW), WAIT_MS)
        rule.waitUntilAtLeastOneExists(hasText("Draw the login page"), WAIT_MS)
        rule.waitForIdle()
        assertEquals(before, top())
    }

    @Test fun openFileCardOpensTheSketch() {
        show {
            val open = use(OPEN_TOOL, "path" to SKETCH)
            listOf(open, result(open, "Opened $SKETCH in the editor"), say("There it is."))
        }
        scrollTo(hasText("Draw the login page"))
        opensAndComesBack { rule.onNodeWithText("Open").performClick() }
    }

    @Test fun pathInAReplyOpensTheSketch() {
        show { listOf(say("`$SKETCH`")) }
        scrollTo(hasText("Draw the login page"))
        opensAndComesBack { tapPath(SKETCH) }
    }

    @Test fun aSketchThatIsGoneSaysSo() {
        show { listOf(say("`.agentview/sketches/$GONE.html`")) }
        scrollTo(hasText("Draw the login page"))
        tapPath(".agentview/sketches/$GONE.html")
        rule.waitUntilAtLeastOneExists(hasText("Could not show the sketch"), WAIT_MS)
    }

    @Test fun otherFilesStillOpenInTheFileSheet() {
        show { listOf(say("`$EDITED`")) }
        scrollTo(hasText("Draw the login page"))
        tapPath(EDITED)
        rule.waitUntilAtLeastOneExists(hasText("File"), WAIT_MS)
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
