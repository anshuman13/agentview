package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import kotlinx.coroutines.CoroutineScope
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

// An overdue open meeting action shows the Overdue badge under its meta and no Late prefix.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ActionLineTest {
    @get:Rule val rule = createComposeRule()

    private val now = System.currentTimeMillis()
    private val meeting = Row("meetings", "m1", WORK, f = mapOf("title" to toJson("Weekly sync")))
    private val actions = TaskActions(
        CodexStore(
            CoroutineScope(EmptyCoroutineContext),
            { _, _ -> "" },
            { "" },
            { false },
            {},
            { now },
            EmptyCoroutineContext,
            null
        ),
        { _, _ -> }
    )

    private fun show(at: Long) {
        val r = Row(
            "items",
            "a1",
            WORK,
            f = mapOf("title" to toJson("Send the notes"), "status" to toJson("open"), "at" to toJson(at))
        )
        rule.setContent { AgentViewTheme("light") { ActionLine(r, meeting, now, actions, readOnly = true) } }
    }

    @Test fun overdueShowsBadge() {
        val at = now - 86_400_000
        show(at)
        rule.onNodeWithText("Overdue", useUnmergedTree = true).assertExists()
        rule.onNodeWithText(whenText(at, now), substring = true, useUnmergedTree = true).assertExists()
        rule.onAllNodesWithText("Late", substring = true, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test fun dueTomorrowHasNoBadge() {
        show(now + 86_400_000)
        rule.onAllNodesWithText("Overdue", useUnmergedTree = true).assertCountEquals(0)
    }
}
