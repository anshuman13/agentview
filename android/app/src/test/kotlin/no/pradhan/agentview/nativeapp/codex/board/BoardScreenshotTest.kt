package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.test.TestScope
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.newCapture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

private const val NOW = 1_780_000_000_000L
private const val APP = "/code/notes-app"

// The same cards as the web e2e board (web/e2e/screens.ts): a long title, one card with every field, one with none,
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
    private val said = mutableListOf<String>()
    private val store =
        CodexStore(TestScope(), { _, _ -> "" }, { "" }, { true }, {}, { NOW }, EmptyCoroutineContext, null)
    private val act = BoardActions(store, { text, _ -> said += text }) { NOW }

    private fun start(cards: List<Row> = CARDS, view: BoardView = BoardView(), display: Boolean = false) {
        cards.forEach { store.add(it) }
        if (view != BoardView()) act.saveView(view)
        rule.setContent {
            AgentViewTheme(theme) {
                Column(Modifier.fillMaxSize().background(av.bg)) {
                    PageHeader("Board") { IconBtn("settings", "Display", {}) }
                    val st by store.state.collectAsState()
                    Column(Modifier.weight(1f)) {
                        BoardPage(BoardData(st.items, st.briefs, null, NOW, false, INFO), act, display) {}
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

    @Test fun board() {
        start()
        rule.waitUntilAtLeastOneExists(hasText("Offline mode for the phone app"))
        snap("columns")
    }

    @Test fun empty() {
        start(emptyList())
        rule.waitUntilAtLeastOneExists(hasText("No cards yet"))
        snap("empty")
    }

    @Test fun list() {
        start(view = BoardView(layout = Layout.List))
        rule.waitUntilAtLeastOneExists(hasText("Share sheet"))
        snap("list")
    }

    @Test fun lanes() {
        start(view = BoardView(rows = Rows.Repo))
        rule.waitUntilAtLeastOneExists(hasText("notes-app"))
        snap("lanes")
    }

    @Test fun display() {
        start(display = true)
        rule.waitUntilAtLeastOneExists(hasText("Card fields"))
        snap("display")
    }

    @Test fun cardSheet() {
        start()
        rule.onNodeWithText("Offline mode for the phone app").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Tokens used"))
        snap("sheet")
    }

    @Test fun cardMenu() {
        start()
        rule.onAllNodesWithContentDescription("More").onFirst().performClick()
        rule.waitUntilAtLeastOneExists(hasText("Move to"))
        snap("menu")
    }

    // A column mid-snap: the finger is still down after a short swipe.
    @Test fun midSnap() {
        start()
        rule.onNodeWithText("Print styles").performTouchInput {
            down(center)
            moveBy(Offset(-width * 0.6f, 0f))
        }
        snap("midsnap")
    }

    // Long-press picks Print styles up; held over Offline mode it shows the drop line above it.
    @Test fun drag() {
        start()
        val tile = rule.onNodeWithText("Print styles")
        tile.performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, -height * 1.6f))
        }
        snap("drag")
        rule.onAllNodesWithText("Print styles").onFirst().performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(-1.0, store.state.value.items.first { it.id == "c2" }.boardOrder)
    }

    // In the List, a row dragged into the next section moves the card to that column, with its snack.
    @Test fun listDrag() {
        start(view = BoardView(layout = Layout.List))
        rule.onNodeWithText("Print styles").performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, height * 2.5f))
        }
        snap("list_drag")
        rule.onAllNodesWithText("Print styles").onFirst().performTouchInput { up() }
        rule.waitForIdle()
        assertEquals("planned", store.state.value.items.first { it.id == "c2" }.board)
        assertEquals(listOf("Moved to Planned"), said)
    }
}
