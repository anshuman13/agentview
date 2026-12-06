package no.pradhan.agentview.nativeapp.codex

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import no.pradhan.agentview.nativeapp.codex.overview.OverdueFoldRow
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The Overview fold row for three or more overdue tasks carries the Overdue badge.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class OverdueFoldRowTest {
    @get:Rule val rule = createComposeRule()

    @Test fun foldRowSaysOverdue() {
        rule.setContent { AgentViewTheme("light") { OverdueFoldRow(3) {} } }
        rule.onNodeWithText("3 overdue", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Overdue", useUnmergedTree = true).assertExists()
        rule.onAllNodesWithText("Late", substring = true, useUnmergedTree = true).assertCountEquals(0)
    }
}
