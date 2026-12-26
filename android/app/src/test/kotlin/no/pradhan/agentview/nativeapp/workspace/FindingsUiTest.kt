package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.ConcurrentHashMap

@OptIn(ExperimentalTestApi::class, ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class FindingsUiTest {
    @get:Rule val rule = createComposeRule()
    private val answers = ConcurrentHashMap<String, String>()
    private val fx = ChatFixture(answers, readOnly = false)
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    @After fun close() {
        scope.cancel()
        fx.close()
    }

    private fun review(vararg names: String, left: Int = 0) = names.joinToString(
        ",",
        """{"repo":"$CWD","target":"local","at":1,"done":$left,"findings":[""",
        "]}"
    ) { """{"file":"$it.kt","line":1,"summary":"$it"}""" }

    private fun open() {
        fx.show(emptyList())
        rule.setContent { AgentViewTheme("light") { Column { Findings(fx.hub, "local") } } }
    }

    private fun waitFor(text: String) = rule.waitUntilAtLeastOneExists(hasText(text), WAIT_MS)

    @Test fun aFailedLoadSaysSoAndRetryLoadsIt() {
        open()
        waitFor("The findings could not be loaded.")
        answers["/api/findings"] = review()
        rule.onNodeWithText("Retry").performClick()
        waitFor("The review found nothing")
    }

    @Test fun undoPutsASwipedFindingBackInItsPlace() {
        answers["/api/findings"] = review("One", "Two", "Three")
        answers["/api/findings/dismiss"] = review("One", "Three", left = 1)
        answers["/api/findings/restore"] = review("One", "Two", "Three")
        val note = scope.async(start = CoroutineStart.UNDISPATCHED) { fx.hub.undoable.first() }
        open()
        waitFor("Two")
        rule.onNode(hasText("Two") and hasClickAction()).performTouchInput { swipeLeft() }
        rule.waitUntilDoesNotExist(hasText("Two"), WAIT_MS)
        rule.waitUntil(WAIT_MS) { note.isCompleted }
        val left = note.getCompleted()
        assertEquals("Left as it is", left.text)
        rule.runOnUiThread { left.undo!!() }
        waitFor("Two")
        val tops = listOf("One", "Two", "Three").map { rule.onNodeWithText(it).getUnclippedBoundsInRoot().top }
        assertTrue(tops[0] < tops[1] && tops[1] < tops[2])
    }

    private companion object {
        const val WAIT_MS = 10_000L
    }
}
