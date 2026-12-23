package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ThreadPageTest {
    @get:Rule val rule = createComposeRule()

    private val job = Job()
    private var st by mutableStateOf(CodexState())
    private var card by mutableStateOf(120.dp)

    @After fun stop() = job.cancel()

    private fun questions(range: IntRange) =
        range.map { newQuestion("Question $it?", WORK, now - (100 - it) * HOUR_MS / 10, "q$it") }

    private fun show(rows: IntRange) {
        st = CodexState(thread = questions(rows))
        val store = CodexStore(
            CoroutineScope(job),
            { _, _ -> throw IOException("offline") },
            { throw IOException("offline") },
            { true },
            {},
            { now },
            EmptyCoroutineContext,
            null
        )
        val ops = ThreadOps(store) { now }
        val does = ThreadDoes(ops, false, {}, {}, {}, {}, RowCardDoes(ops, { _, _ -> }, {}, {}))
        rule.setContent {
            AgentViewTheme("light") {
                ThreadPage(st, null, now, does, {}) {
                    Box(Modifier.fillMaxWidth().height(card).testTag("card"))
                }
            }
        }
        rule.waitForIdle()
    }

    // The card ends at the bottom of the screen, but for the list's own padding.
    private fun assertAtTheEnd(newest: Int) {
        rule.waitForIdle()
        rule.onNodeWithText("Question $newest?").assertExists()
        val shown = rule.onNodeWithTag("card").fetchSemanticsNode()
        val screen = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val end = shown.positionInRoot.y + shown.size.height
        assertEquals(screen.bottom, end, with(rule.density) { 8.dp.toPx() })
    }

    @Test fun aNewMessageShowsWithTheCardUnderIt() {
        show(1..30)
        assertAtTheEnd(30)
        st = CodexState(thread = questions(1..31))
        assertAtTheEnd(31)
    }

    @Test fun aNewMessageBringsTheReaderDownFromFurtherUp() {
        show(1..30)
        rule.onRoot().performTouchInput { swipeDown() }
        rule.waitForIdle()
        st = CodexState(thread = questions(1..31))
        assertAtTheEnd(31)
    }

    @Test fun theFirstSyncEndsAtTheNewestMessage() {
        card = 0.dp
        show(1..1)
        for (n in listOf(5, 20, 60)) {
            st = CodexState(thread = questions(1..n))
            rule.mainClock.advanceTimeBy(32)
        }
        card = 120.dp
        assertAtTheEnd(60)
    }
}
