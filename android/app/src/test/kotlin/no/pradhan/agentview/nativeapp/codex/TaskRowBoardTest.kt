package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import no.pradhan.agentview.nativeapp.codex.overview.TodayRowText
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

// An overdue task in a 280dp board column keeps its title at full width with the Overdue badge under it.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class TaskRowBoardTest {
    @get:Rule val rule = createComposeRule()

    private val now = System.currentTimeMillis()
    private val title = "Send the quarterly budget numbers to finance"
    private val row = Row(
        "items",
        "o1",
        WORK,
        f = mapOf("title" to toJson(title), "status" to toJson("open"), "at" to toJson(now - 86_400_000))
    )
    private val actions = TaskActions(
        CodexStore(CoroutineScope(EmptyCoroutineContext), { _, _ -> "" }, {
            ""
        }, { false }, {}, { now }, EmptyCoroutineContext, null),
        { _, _ -> }
    )

    private fun bounds(stacked: Boolean): Pair<Rect, Rect> {
        rule.setContent {
            AgentViewTheme("light") {
                Box(
                    Modifier.width(280.dp)
                ) { TaskRowView(row, now, actions, today = TodayRowText(true, null), stacked = stacked) {} }
            }
        }
        rule.waitForIdle()
        val t = rule.onNodeWithText("Send the", substring = true, useUnmergedTree = true).getBoundsInRoot()
        val b = rule.onNodeWithText("Overdue", useUnmergedTree = true).getBoundsInRoot()
        return Rect(t.left.value, t.top.value, t.right.value, t.bottom.value) to
            Rect(b.left.value, b.top.value, b.right.value, b.bottom.value)
    }

    @Test fun stackedPutsTheBadgeUnderAFullWidthTitle() {
        val (t, b) = bounds(true)
        assertTrue("title ${t.width}dp wide", t.width >= 140f)
        assertTrue("badge top ${b.top} under title bottom ${t.bottom}", b.top >= t.bottom)
    }

    @Test fun plainKeepsTheBadgeBesideTheTitle() {
        val (t, b) = bounds(false)
        assertTrue("badge left ${b.left} right of title ${t.right}", b.left >= t.right)
        assertTrue("badge top ${b.top} above title bottom ${t.bottom}", b.top < t.bottom)
    }
}
