package no.pradhan.agentview.nativeapp.chat.transcript.reply

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import io.github.anshuman13.tilework.SnackHost
import io.github.anshuman13.tilework.SnackResult
import io.github.anshuman13.tilework.SnackState
import io.github.anshuman13.tilework.rememberShowSnack
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.ChatScreen
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.WentBack
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class GoBackScreenTest {
    @get:Rule val rule = createComposeRule()
    private val preview = "/api/rewind/preview" to """{"files":["prices.ts"],"insertions":1,"deletions":0}"""
    private val fx = ChatFixture(mapOf("/api/chat/subchats" to "[]", preview), readOnly = false)

    @After fun close() = fx.close()

    private fun waitFor(text: String) = rule.waitUntilAtLeastOneExists(hasText(text), WAIT_MS)

    @Test fun theMessageComesBackIntoTheBoxAndUndoTakesItOut() {
        fx.show(
            listOf(
                ChatEvent("u1", "user", MESSAGE),
                ChatEvent("a1", "assistant", "Done."),
            )
        )
        lateinit var say: suspend (String, String?, Long) -> SnackResult
        rule.setContent {
            AgentViewTheme("light") {
                val snacks = remember { SnackState() }
                say = rememberShowSnack(snacks)
                Box(Modifier.fillMaxSize()) {
                    ChatScreen(fx.hub)
                    SnackHost(snacks, Modifier.align(Alignment.BottomCenter), fx.hub.shell.snackFloor)
                }
            }
        }
        rule.waitUntilAtLeastOneExists(hasContentDescription("Reply actions"), WAIT_MS)
        rule.onNodeWithContentDescription("Reply actions").performClick()
        val menu = listOf("Copy", "Go on in a new chat", "Go back to before this")
        val tops = menu.map { rule.onNodeWithText(it).fetchSemanticsNode().positionInRoot.y }
        assertEquals("the desktop has the same order", tops.sorted(), tops)
        rule.onNodeWithText("Go back to before this").performClick()
        waitFor("prices.ts")
        rule.onNodeWithText("Go back").performClick()
        rule.waitUntilAtLeastOneExists(hasText(MESSAGE) and hasSetTextAction(), WAIT_MS)

        val session = SessionInfo(id = CHAT, sessionId = CHAT, cwd = CWD, wentBack = WentBack("u1", MESSAGE, 1))
        fx.hub.store.handle(ServerMessage.Init(CHAT, emptyList(), 0, session, emptyList()))
        waitFor("1 file changed back")
        val line = rule.onNodeWithText("1 file changed back").fetchSemanticsNode().positionInRoot.y
        val shown = MainScope().launch { say(SNACK, null, WAIT_MS) }
        waitFor(SNACK)
        val snack = rule.onNodeWithText(SNACK).fetchSemanticsNode().boundsInRoot.bottom
        assertTrue("a message ends at $snack, over the line at $line", snack <= line)
        shown.cancel()
        rule.onNodeWithText("Undo").performClick()
        rule.waitUntilDoesNotExist(hasText(MESSAGE) and hasSetTextAction(), WAIT_MS)
        assertEquals("", fx.hub.draft(CHAT))
    }

    private companion object {
        const val WAIT_MS = 10_000L
        const val SNACK = "Saved to your notes"
        const val MESSAGE = "A check is 40"
    }
}
