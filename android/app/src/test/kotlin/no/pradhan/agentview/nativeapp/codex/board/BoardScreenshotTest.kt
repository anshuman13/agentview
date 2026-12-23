package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.test.TestScope
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.newCapture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

private const val NOW = 1_780_000_000_000L
private const val APP = "/code/notes-app"

// A long title, one card with every field, one with none,
// Building over its limit of 2, and Dropped hidden in the rail.
private fun card(id: String, board: String, order: Double, title: String, extra: Map<String, Any?> = emptyMap()) =
    newCapture(title, CARD, "work", NOW, extra = mapOf("board" to board, "board_order" to order) + extra, id = id)

private val CARDS = listOf(
    card(
        "c1",
        "ideas",
        0.0,
        "Offline mode for the phone app",
        mapOf(
            "repo" to APP,
            "priority" to 3,
            "spec" to ".agentview/specs/offline.md",
            "est_tokens" to 400_000L,
            "tags" to "mobile sync"
        )
    ),
    card("c2", "ideas", 1.0, "Print styles"),
    card(
        "c3",
        "planned",
        0.0,
        "Stream large archive imports in chunks instead of loading the whole file into memory at once, with progress",
        mapOf("repo" to APP, "est_tokens" to 2_000_000L)
    ),
    card("c4", "building", 0.0, "Search inside attachments", mapOf("repo" to "/code/search", "est_tokens" to 400_000L)),
    card("c5", "building", 1.0, "Faster cold start", mapOf("repo" to APP, "est_tokens" to 200_000L)),
    card("c6", "building", 2.0, "Share sheet", mapOf("repo" to APP)),
    card(
        "c7",
        "check",
        0.0,
        "Billing page copy",
        mapOf("repo" to "/code/site", "spec" to ".agentview/specs/billing.md")
    ),
    card("c8", "done", 0.0, "Export to PDF", mapOf("repo" to APP)),
    card("c10", "dropped", 0.0, "Old sync protocol"),
)

private fun t(n: Long) = CardInfo(n / 4, n / 4, n / 4, n / 4)
private val INFO = mapOf(
    "c1" to t(120_000).copy(done = 4, total = 7),
    "c4" to t(320_000),
    "c5" to t(260_000),
    "c7" to CardInfo(missing = true),
)

// The phone board on Roborazzi goldens in src/test/screenshots, light and dark; docs/macs.md says how to record them.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class BoardScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private val store =
        CodexStore(TestScope(), { _, _ -> "" }, { "" }, { true }, {}, { NOW }, EmptyCoroutineContext, null)
    private val act = BoardActions(store, { _, _ -> }) { NOW }

    private fun start(cards: List<Row> = CARDS) {
        cards.forEach { store.add(it) }
        rule.setContent {
            AgentViewTheme(theme) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    Column(Modifier.fillMaxSize().background(av.bg)) {
                        PageHeader("Board") { IconBtn("settings", "Display", {}) }
                        val st by store.state.collectAsState()
                        Column(Modifier.weight(1f)) {
                            BoardPage(BoardData(st.items, st.briefs, null, NOW, false, INFO), act, false) {}
                        }
                    }
                }
            }
        }
    }

    private fun snap(name: String) {
        for (th in listOf("light", "dark")) {
            theme = th
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/board_${name}_$th.png")
        }
    }

    // The columns without a card are named in one line.
    @Test fun few() {
        start(CARDS.filter { it.id == "c2" || it.id == "c4" })
        rule.waitUntilAtLeastOneExists(hasText("Print styles"))
        snap("few")
    }

    @Test fun board() {
        start()
        rule.waitUntilAtLeastOneExists(hasText("Offline mode for the phone app"))
        snap("columns")
        scale = 1.3f
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/board_large_dark.png")
    }
}
