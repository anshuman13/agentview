package no.pradhan.agentview.nativeapp.codex.overview

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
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

private val FULL = CodexState(
    items = with(HomeFixture) { listOf(rollout, room, badges, plan, milk, travel, late) },
    meetings = listOf(HomeFixture.oneToOne, HomeFixture.interview),
    loaded = true
)

// Home full, empty and with a calendar that does not sync, and Go through for each thing that can need you.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class HomeScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private var state by mutableStateOf(FULL)

    // A new page for each picture, so none starts where the one before was.
    private var shot by mutableStateOf("")

    @Before fun open() {
        codexZone = HomeFixture.zone
        val app = RuntimeEnvironment.getApplication()
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        fixture = ChatFixture(readOnly = false)
    }

    @After fun close() = fixture.close()

    private fun chats(vararg c: LiveChat) = fixture.hub.store.handle(ServerMessage.Live(c.toList()))

    private fun show(page: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme(theme) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Box(Modifier.fillMaxSize().background(av.bg)) { key(shot) { page() } }
            }
        }
    }

    private fun shoot(name: String, st: CodexState, t: String) {
        shot = name
        state = st
        theme = t
        rule.waitForIdle()
        capture("${name}_$t")
    }

    private fun capture(name: String) = captureScreenRoboImage("src/test/screenshots/$name.png")

    @Test fun home() {
        chats(HomeFixture.login)
        show { Home() }
        for (t in listOf("light", "dark")) shoot("home_full", FULL, t)
        rule.onNodeWithText("Go through all 4").assertIsDisplayed()
        scale = 1.3f
        shoot("home_large", FULL, "dark")
        scale = 1f
        chats()
        val fault = SyncScan("calendar:work", ok = 1, error = "expired", failed = 2)
        for (t in listOf("light", "dark")) {
            shoot("home_empty", CodexState(loaded = true), t)
            shoot("home_fault", FULL.copy(scans = listOf(fault)), t)
        }
    }

    @Composable
    private fun Home() = Column {
        PageHeader(homeTitle(now), onMenu = {}) { IconBtn("search", "Search", {}) }
        val actions = TaskActions(fixture.hub.codex, { _, _ -> })
        OverviewPage(fixture.hub, state, null, now, actions, HomeLinks({}, {}, {}, {}, {}))
    }

    private fun only(vararg r: Row) = CodexState(items = r.toList(), loaded = true)

    @Test fun goThrough() {
        show { Go() }
        for (t in listOf("light", "dark")) {
            chats()
            shoot("go_draft", only(HomeFixture.rollout, HomeFixture.room), t)
            shoot("go_write", only(HomeFixture.room), t)
            shoot("go_confirm", only(HomeFixture.badges), t)
            rule.onRoot().performTouchInput { swipeLeft() }
            rule.waitForIdle()
            capture("go_end_$t")
            chats(HomeFixture.login)
            shoot("go_chat", only(HomeFixture.room), t)
        }
        chats()
        scale = 1.3f
        shoot("go_large", only(HomeFixture.rollout), "dark")
    }

    @Test fun theNextSlidesInWhenOneIsDone() {
        show { Go() }
        state = only(HomeFixture.rollout, HomeFixture.room)
        shot = "two"
        rule.onNodeWithText("1 of 2").assertIsDisplayed()
        state = only(HomeFixture.room)
        rule.waitForIdle()
        rule.onNodeWithText("2 of 2").assertIsDisplayed()
        state = only()
        rule.waitForIdle()
        rule.onNodeWithText("That was all").assertIsDisplayed()
    }

    @Composable
    private fun Go() {
        val hub = fixture.hub
        GoThroughPage(hub, state, null, now, ReplyOps(hub.api, hub.writes, hub.codex) { _, _ -> }, {}, {})
    }
}
