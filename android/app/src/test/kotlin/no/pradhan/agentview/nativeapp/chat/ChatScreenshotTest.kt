package no.pradhan.agentview.nativeapp.chat

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Checked against the images in src/test/screenshots; AGENTS.md, Checks, says how to record them again.
// Markdown is laid out off the main thread, so a loaded machine may take a while.
private const val TEXT_WAIT_MS = 10_000L

@OptIn(ExperimentalRoborazziApi::class, ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture()
    private val host = ChatHost(fx.hub)

    @After fun close() = fx.close()

    private fun start() = rule.setContent { host.Content() }

    private fun snap(name: String) {
        for (theme in listOf("light", "dark")) {
            host.theme = theme
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/chat_${name}_$theme.png")
        }
    }

    @Test fun replyWithCodeAndEdits() {
        fx.show(finishedTurn())
        start()
        rule.waitUntilAtLeastOneExists(hasText("Edited 1 file", substring = true))
        rule.waitUntilAtLeastOneExists(hasText("The tests pass."), TEXT_WAIT_MS)
        snap("reply")
    }
}
