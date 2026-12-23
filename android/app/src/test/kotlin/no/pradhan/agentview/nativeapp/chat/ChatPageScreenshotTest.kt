package no.pradhan.agentview.nativeapp.chat

import android.provider.Settings
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The chat as a page of its own, with Back and without tabs; images in src/test/screenshots.
@OptIn(ExperimentalRoborazziApi::class, ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatPageScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]"), readOnly = false)
    private val host = ChatHost(fx.hub, onBack = {})
    private var textScale by mutableFloatStateOf(1f)

    @Before fun still() {
        Settings.Global.putFloat(
            RuntimeEnvironment.getApplication().contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f
        )
    }

    @After fun close() = fx.close()

    private val works = LiveChat(CHAT, "Add a footer", CWD, running = true, sessionId = CHAT, provider = "claude")
    private val asks = LiveChat("other", "Sort the album", CWD, running = true, pending = 1, sessionId = "other")
    private val build = ChatRun(
        "r",
        "build",
        ".agentview/specs/footer.md",
        chatId = CHAT,
        sessionId = CHAT,
        phase = "task",
        progress = "2 of 9",
        task = "Show the version"
    )

    private fun events(): List<ChatEvent> {
        val e = Events()
        return listOf(e.user("Add a footer to every page"), e.say("I will start with the shared layout."))
    }

    private fun start(until: String, live: LiveChat = works, pending: List<Pending> = emptyList()) {
        fx.show(events(), live, pending = pending)
        fx.hub.store.handle(ServerMessage.Live(listOf(live, asks)))
        rule.setContent {
            val density = Density(LocalDensity.current.density, textScale)
            CompositionLocalProvider(LocalDensity provides density) { host.Content() }
        }
        rule.waitUntilAtLeastOneExists(hasText(until, substring = true), WAIT_MS)
    }

    private fun shot(name: String) {
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/chat_page_$name.png")
    }

    private fun snap(name: String) {
        for (theme in listOf("light", "dark")) {
            host.theme = theme
            shot("${name}_$theme")
        }
    }

    @Test fun aWorkingChatHasTheRunningLine() {
        fx.hub.store.handle(ServerMessage.Runs(listOf(build)))
        start("Build: task 3 of 9")
        rule.waitUntilAtLeastOneExists(hasText("1 needs you"), WAIT_MS)
        snap("working")
        textScale = LARGE
        shot("working_large_dark")
    }

    @Test fun aChatThatWaits() {
        val input = JsonObject(mapOf("command" to JsonPrimitive("bun install")))
        val ask = Pending.Permission("p", "Bash", "Install the packages", "", input, true, false)
        start("Install the packages", works.copy(pending = 1), listOf(ask))
        snap("waits")
    }

    @Test fun theMenu() {
        start("I will start")
        rule.onNodeWithContentDescription("More").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Find in chat"), WAIT_MS)
        snap("menu")
    }

    private companion object {
        const val WAIT_MS = 5_000L
        const val LARGE = 1.3f
    }
}
