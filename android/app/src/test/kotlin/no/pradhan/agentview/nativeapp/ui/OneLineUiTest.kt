package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val LONG = "android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/chat/build/BuildBar.kt"

// A cut OneLine opens to wrap on tap; in a clickable row a long-press shows its full text in a popup instead.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class OneLineUiTest {
    @get:Rule val rule = createComposeRule()

    private fun SemanticsNodeInteraction.layout(): TextLayoutResult {
        val out = mutableListOf<TextLayoutResult>()
        fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(out)
        return out.first()
    }

    @Test fun tapOpensACutTextToAllItsLines() {
        rule.setContent { AgentViewTheme("light") { Box(Modifier.width(120.dp)) { OneLine(LONG) } } }
        val node = rule.onNodeWithText(LONG)
        assertEquals(1, node.layout().lineCount)
        assertTrue(node.layout().isLineEllipsized(0))
        node.performClick()
        rule.waitForIdle()
        assertTrue(node.layout().lineCount > 1)
        assertTrue((0 until node.layout().lineCount).none { node.layout().isLineEllipsized(it) })
        node.performClick()
        rule.waitForIdle()
        assertEquals(1, node.layout().lineCount)
    }

    @Test fun longPressInAClickableRowShowsThePopup() {
        var taps = 0
        rule.setContent {
            AgentViewTheme("light") {
                Box(Modifier.width(200.dp)) { ListRow(LONG, oneLine = true, onClick = { taps++ }) }
            }
        }
        rule.onNodeWithText(LONG).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onAllNodesWithText(LONG).assertCountEquals(2)
        assertEquals(0, taps)
    }

    @Test fun aTapInARowStillOpensTheRow() {
        var taps = 0
        rule.setContent {
            AgentViewTheme("light") {
                Box(Modifier.width(200.dp)) { ListRow(LONG, oneLine = true, onClick = { taps++ }) }
            }
        }
        rule.onNodeWithText(LONG).performClick()
        rule.waitForIdle()
        assertEquals(1, taps)
        rule.onAllNodesWithText(LONG).assertCountEquals(1)
    }
}
