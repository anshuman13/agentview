package no.pradhan.agentview.nativeapp.codex.meetings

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
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PinActions
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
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

private const val WAIT_MS = 10_000L
private val SUMMARY = listOf("The shops start in", "Train on 8 January")

// Meetings with one that is on and with none, the page of a live, a coming and an ended meeting, and a series.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class MeetingsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private var state by mutableStateOf(MeetingFixture.full)
    private var opened by mutableStateOf(MeetingFixture.live)

    // A new page for each picture, so none starts where the one before was.
    private var shot by mutableStateOf("")

    @Before fun open() {
        codexZone = HomeFixture.zone
        val app = RuntimeEnvironment.getApplication()
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        fixture = ChatFixture(readOnly = false)
    }

    @After fun close() = fixture.close()

    private fun show(page: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme(theme) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Box(Modifier.fillMaxSize().background(av.bg)) { key(shot) { page() } }
            }
        }
    }

    // Markdown is read off the main thread, so a page with a summary waits for its text.
    private fun shoot(name: String, t: String, texts: List<String> = emptyList()) {
        shot = name
        theme = t
        rule.waitForIdle()
        for (text in texts) {
            rule.waitUntil(WAIT_MS) {
                rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
            }
        }
        captureScreenRoboImage("src/test/screenshots/${name}_$t.png")
    }

    @Test fun list() {
        show { ListPage() }
        for (t in listOf("light", "dark")) shoot("meetings_live", t)
        rule.onNodeWithText("Grace waits for: Book a room for the review").assertIsDisplayed()
        rule.onNodeWithText("Join").assertIsDisplayed()
        scale = 1.3f
        shoot("meetings_large", "dark")
        scale = 1f
        state = CodexState(loaded = true)
        for (t in listOf("light", "dark")) shoot("meetings_none", t)
        rule.onNodeWithText("No meetings yet").assertIsDisplayed()
    }

    @Test fun page() {
        show { Page() }
        val pages = mapOf(
            "meeting_live" to MeetingFixture.live,
            "meeting_coming" to MeetingFixture.coming,
            "meeting_ended" to MeetingFixture.ended
        )
        pages.forEach { (name, m) ->
            opened = m
            val texts = if (m == MeetingFixture.ended) SUMMARY else emptyList()
            for (t in listOf("light", "dark")) shoot(name, t, texts)
        }
        rule.onNodeWithText("Your actions").assertIsDisplayed()
        scale = 1.3f
        shoot("meeting_large", "dark", SUMMARY)
    }

    // Two that were held with an action left open, and one to come.
    @Test fun series() {
        val last = MeetingFixture.full.meetings.first { it.id == "cal:design-before" }
        val first = HomeFixture.meeting(
            "cal:design-first",
            "Design review",
            HomeFixture.at("16:50", 1),
            HomeFixture.at("17:30", 1),
            "people" to last.str("people"),
            "decisions" to """["Keep the old colours"]"""
        )
        state = CodexState(
            items = listOf(
                HomeFixture.item("icons", "Send the new icons to the shops team", "meeting_id" to last.id),
                HomeFixture.item("colours", "Write down the colours", "meeting_id" to first.id)
            ),
            meetings = listOf(MeetingFixture.coming, last, first),
            loaded = true
        )
        show { SeriesPage(fixture.hub, state, seriesKeyOf(last), now, MeetingMoves({}, {}, {}, {}, {}), ::ctx) }
        for (t in listOf("light", "dark")) shoot("series", t)
        rule.onNodeWithText("Open next").assertIsDisplayed()
        rule.onNodeWithText("Send the new icons to the shops team").assertIsDisplayed()
        scale = 1.3f
        shoot("series_large", "dark")
    }

    @Composable
    private fun ListPage() = Column {
        PageHeader("Meetings", onMenu = {}) { IconBtn("search", "Search", {}) }
        MeetingsListPage(fixture.hub, state, null, now, MeetingRoutes({}, {}, { _, _ -> }, {}))
    }

    @Composable
    private fun Page() = MeetingPage(ctx(opened), null)

    private fun ctx(m: Row): MeetingCtx {
        val hub = fixture.hub
        val say = { _: String, _: (() -> Unit)? -> }
        val ops = CodexOps(
            PinActions(hub.codex, say),
            ReviewOps(hub.codex, say),
            ReplyOps(hub.api, hub.writes, hub.codex, say)
        )
        return MeetingCtx(hub, state, m, now, TaskActions(hub.codex, say), ops, MeetingMoves({}, {}, {}, {}, {}))
    }
}
