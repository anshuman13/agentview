package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.MenuItem

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ItemRowTest {
    @get:Rule val rule = createComposeRule()

    private val did = mutableListOf<String>()

    @Test fun everyActionOfARowIsReachable() {
        rule.setContent {
            AgentViewTheme("dark") {
                ItemRow(
                    "Buy milk",
                    { did += "open" },
                    RowLead.Ring(RingState.Task),
                    onRing = { did += "ring" },
                    start = doneSwipe { did += "done" },
                    end = laterSwipe { did += "later" },
                    menu = { MenuItem("Edit", "edit", {}) }
                )
            }
        }
        val row = rule.onNode(hasText("Buy milk") and hasClickAction())
        row.performClick()
        rule.onRoot().performTouchInput { click(Offset(26.dp.toPx(), 24.dp.toPx())) }
        row.performTouchInput { swipeRight() }
        rule.waitForIdle()
        row.performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertEquals(listOf("open", "ring", "done", "later"), did)

        val spoken = row.fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertEquals(listOf("Done", "Later"), spoken.map { it.label })
        row.performTouchInput { longClick() }
        rule.onNodeWithText("Edit").assertExists()
    }
}
