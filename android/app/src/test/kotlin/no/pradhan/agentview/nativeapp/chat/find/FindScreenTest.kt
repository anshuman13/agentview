package no.pradhan.agentview.nativeapp.chat.find

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.old.FoundMessage
import no.pradhan.agentview.nativeapp.chat.transcript.Transcript
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.net.URI

private const val ALL = 2000
private const val HOUR = 3_600_000L
private const val WAIT_MS = 10_000L

// Finding in a chat of 2,000 messages, of which the phone holds the last 100.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class FindScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(files = ::answer)

    @After fun close() = fx.close()

    private fun text(i: Int) = if (i % 1000 == 0) "The battery check $i" else "Message $i"
    private fun kind(i: Int) = if (i % 2 == 0) "user" else "assistant"
    private fun at(i: Int) = 1_760_000_000_000 + i * HOUR
    private fun json(i: Int) = """{"id":"m$i","kind":"${kind(i)}","text":"${text(i)}","at":${at(i)}}"""
    private fun hit(i: Int) = """{"id":"m$i","who":"user","text":"${text(i)}","at":${at(i)}}"""

    private fun part(from: Int, to: Int) =
        """{"events":[${(from until to).joinToString(",", transform = ::json)}],"earlier":$from,"later":${ALL - to}}"""

    private fun answer(to: URI): ByteArray? {
        val asked = to.query.orEmpty().split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        return when (to.path) {
            "/api/chat/find" -> if (asked["q"] == "battery") "[${hit(0)},${hit(1000)}]" else "[]"
            "/api/chat/days" -> """[{"id":"m1000","at":${at(1000)}},{"id":"m0","at":${at(0)}}]"""
            "/api/chat/events" -> when {
                asked["around"] == "m0" -> part(0, 60)
                asked["around"] == "m1000" -> part(970, 1030)
                asked["after"] == "m59" -> part(60, 120)
                else -> null
            }
            else -> null
        }?.toByteArray()
    }

    private fun until(what: () -> Boolean) = rule.waitUntil(WAIT_MS) {
        rule.mainClock.advanceTimeByFrame()
        what()
    }

    private fun shown() = fx.hub.store.state.value.shown.map { it.id }

    private fun isThere(text: String) = runCatching { rule.onNodeWithText(text).assertIsDisplayed() }.isSuccess

    @Test fun aWordOfTheFirstMessageOpensThatPartAlone() {
        fx.show((1900 until ALL).map { ChatEvent("m$it", kind(it), text = text(it), at = at(it)) })
        val find = ChatFind()
        var page by mutableStateOf(true)
        rule.setContent {
            AgentViewTheme("light") {
                val view by fx.hub.transcript.view.collectAsStateWithLifecycle()
                val found = remember { mutableStateOf<FoundMessage?>(null) }
                Column {
                    if (!page) FindBar(fx.hub, find, { page = true }) { find.at = null }
                    Transcript(
                        fx.hub, view, 0, true, CHAT, CWD, false, false, {}, {}, {}, ChatFinds(null, found),
                        Modifier.height(600.dp)
                    )
                }
                if (page) FindPage(fx.hub, CHAT, "claude", find) { page = false }
            }
        }
        rule.onNode(hasSetTextAction()).performTextReplacement("tyre")
        until { isThere("No message has \u201ctyre\u201d") }
        rule.onNodeWithText("Clear search").performClick()
        rule.onNode(hasSetTextAction()).performTextReplacement("battery")
        until { isThere("The battery check 0") }
        rule.onNodeWithText("The battery check 0").performClick()
        until { shown().first() == "m0" && !page && isThere("The battery check 0") }
        assertEquals("nothing between it and the newest is loaded", 60, shown().size)
        rule.onNodeWithText("1 of 2").assertIsDisplayed()

        // Reading on loads what came after, which is not new.
        until {
            rule.onNode(hasScrollToIndexAction()).performTouchInput { swipeUp() }
            shown().last() == "m119"
        }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Jump to latest").assertIsDisplayed()

        rule.onNodeWithContentDescription("Next").performClick()
        until { shown().first() == "m970" && isThere("The battery check 1000") }
        rule.onNodeWithText("2 of 2").assertIsDisplayed()
        rule.onNodeWithContentDescription("Next").performClick()
        until { shown().first() == "m0" && isThere("The battery check 0") }

        rule.onNodeWithContentDescription("Jump to latest", substring = true).performClick()
        until { shown().last() == "m1999" && isThere("Message 1999") }
        assertEquals(100, shown().size)
    }
}
