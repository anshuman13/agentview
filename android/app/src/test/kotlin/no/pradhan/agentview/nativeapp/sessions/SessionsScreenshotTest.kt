package no.pradhan.agentview.nativeapp.sessions

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import no.pradhan.agentview.nativeapp.app.MoreSheet
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.chat.RepoChoice
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val MINUTE = 60_000L
private const val HOUR = 60 * MINUTE

// Sessions with a permission waiting, with nothing waiting and without chats, and the More sheet.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class SessionsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private val now = System.currentTimeMillis()

    @Before fun open() {
        val app = RuntimeEnvironment.getApplication()
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        fixture = ChatFixture(readOnly = false)
    }

    @After fun close() = fixture.close()

    private fun chat(id: String, title: String, project: String, ago: Long) =
        LiveChat(id, title, "/repo/$project", lastActive = now - ago, sessionId = id)

    private val login = chat("login", "Fix the login bug", "agentview", 0).copy(
        pending = 1,
        request = buildJsonObject {
            put("kind", "permission")
            put("id", "p1")
            put("toolName", "Bash")
            put("title", "Run the end-to-end tests?")
            putJsonObject("input") { put("command", "bun run test:e2e") }
        }
    )
    private val others = listOf(
        chat("pages", "Every desktop page rebuilt", "agentview", 0)
            .copy(running = true, run = LiveRun("r", "build", progress = "8 of 24")),
        chat("notes", "Import the old notes", "notes", 0).copy(running = true, now = LiveNow("Checking dates")),
        chat("trip", "Plan the trip page", "travel", 12 * MINUTE)
            .copy(unseen = true, last = "Wrote the plan, one question"),
        chat("footer", "Add a footer", "agentview", 0)
            .copy(running = true, now = LiveNow("Editing the layout"), spawnedBy = "plan", run = LiveRun("f", "build"))
    )
    private val saved = listOf(
        SavedSession("plan", "Plan the new footer", "/repo/agentview", lastModified = now - HOUR),
        SavedSession("notes-old", "Sort the inbox", "/repo/notes-web", lastModified = now - 3 * HOUR),
        SavedSession("rate", "Watch the exchange rate", "/repo/travel", lastModified = now - 26 * HOUR)
    ) + List(12) { SavedSession("s$it", "Tidy up part ${it + 1}", "/repo/shop", lastModified = now - (30 + it) * HOUR) }

    private fun shoot(name: String) {
        for (t in listOf("light", "dark")) {
            theme = t
            capture("${name}_$t")
        }
    }

    private fun capture(name: String) {
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/$name.png")
    }

    private fun show(live: List<LiveChat>, chats: List<SavedSession> = saved) {
        fixture.hub.store.handle(ServerMessage.Live(live))
        fixture.hub.workspace.value = Workspace(listOf(Repo("agentview", "/repo/agentview")), saved = chats)
    }

    @Test fun sessions() {
        show(listOf(login) + others)
        rule.setContent {
            AgentViewTheme(theme) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    Box(Modifier.fillMaxSize().background(av.bg)) { SessionsScreen(fixture.hub, {}, {}) }
                }
            }
        }
        rule.onNodeWithText("Allow").assertIsDisplayed()
        shoot("sessions_ask")
        scale = 1.3f
        capture("sessions_large")
        scale = 1f
        show(others)
        rule.onNodeWithText("Allow").assertDoesNotExist()
        shoot("sessions_calm")
        show(emptyList(), emptyList())
        shoot("sessions_empty")
    }

    private val repos = listOf("agentview", "tilework", "tilework-gpui", "tilework-compose", "shop", "notes")
        .map { RepoChoice("/repo/$it", it, "~/repo · main") }

    @Test fun newChat() {
        rule.setContent {
            AgentViewTheme(theme) {
                Box(Modifier.fillMaxSize().background(av.bg)) { NewChatSheet(fixture.hub, "/repo/agentview", repos, {}) }
            }
        }
        shoot("new_chat")
        rule.onNodeWithText("Auto").performClick()
        shoot("new_chat_start_as")
        rule.onNodeWithText("Plan first").performClick()
        rule.onNodeWithText("agentview").performClick()
        shoot("new_chat_projects")
        rule.onNodeWithText("Find a project").performTextInput("tile")
        rule.onNodeWithText("shop").assertDoesNotExist()
        shoot("new_chat_found")
    }

    @Test fun more() {
        rule.setContent {
            AgentViewTheme(theme) {
                Box(Modifier.fillMaxSize().background(av.bg)) { MoreSheet(true, emptyList(), {}, {}) }
            }
        }
        rule.onNodeWithText("Show more").assertIsDisplayed()
        shoot("more")
    }
}
