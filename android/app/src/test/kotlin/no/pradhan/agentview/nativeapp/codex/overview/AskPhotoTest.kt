package no.pradhan.agentview.nativeapp.codex.overview

import android.os.Looper
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.thread.newQuestion
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.Collections

private const val PHOTO = "/api/assistant/photo"
private const val NAME = "11111111-2222-4333-8444-555555555555.jpg"
private const val WAIT_MS = 10_000L

// A photo as the answer to a job that waits, from the box under the thread.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class AskPhotoTest {
    @get:Rule val rule = createComposeRule()
    private var away = false
    private val asked = Collections.synchronizedList(mutableListOf<String>())
    private val fx = ChatFixture(readOnly = false, files = { u ->
        asked += u.path
        if (away) error("away")
        if (u.path == PHOTO) """{"name":"$NAME"}""".toByteArray() else null
    })
    private val now = System.currentTimeMillis()
    private val job = edited(
        newQuestion("Order a lock", WORK, now - 2, "j"),
        mapOf("kind" to "job", "state" to "waiting", "step" to """{"title":"A lock","ask":{"text":"Which one?"}}"""),
        now - 1
    )

    @After fun close() = fx.close()

    // What a request brings back runs on the main thread.
    private fun waitFor(done: () -> Boolean) = rule.waitUntil(WAIT_MS) {
        shadowOf(Looper.getMainLooper()).idle()
        done()
    }

    private fun stored(): Row = fx.hub.codex.current(job)

    private fun kept() = File(RuntimeEnvironment.getApplication().noBackupFilesDir, "asked").list().orEmpty().size

    private fun box(words: String): String {
        val mark = runBlocking { fx.hub.keepAskPhoto("jpg".toByteArray()) }
        fx.hub.setCodexDraft("$words $mark ")
        fx.hub.codex.add(job)
        rule.setContent {
            AgentViewTheme("light") {
                AskBar(fx.hub, CodexState(thread = listOf(job)), null, now, Tab.Codex, {})
            }
        }
        rule.onNodeWithText("Answer to Mordin").assertIsDisplayed()
        return fx.hub.codexDraft.value
    }

    @Test fun aPhotoWithASentenceAnswersTheJob() {
        box("This one")
        rule.onNodeWithContentDescription("Send").performClick()
        waitFor { stored().str("state") == "asked" }
        assertEquals("This one [Image: $NAME]", stored().str("answer"))
        waitFor { kept() == 0 }
        assertEquals("", fx.hub.codexDraft.value)
        assertEquals(emptyList<String>(), fx.sent)
    }

    @Test fun withoutAConnectionTheWordsAndThePhotoStayWithRetry() {
        away = true
        val typed = box("This one")
        rule.onNodeWithContentDescription("Send").performClick()
        waitFor { fx.hub.askSend.value.failed != null }
        rule.onNodeWithText("Not sent: Not connected, that did not reach the server").assertIsDisplayed()
        assertEquals(typed, fx.hub.codexDraft.value)
        assertEquals("waiting", stored().str("state"))
        assertEquals(1, kept())

        away = false
        rule.onNodeWithText("Retry").performClick()
        waitFor { stored().str("state") == "asked" }
        assertEquals("This one [Image: $NAME]", stored().str("answer"))
    }

    @Test fun aJobAnsweredMeanwhileIsSaid() {
        val typed = box("This one")
        fx.hub.codex.update(job, mapOf("state" to "stopped"))
        rule.onNodeWithContentDescription("Send").performClick()
        waitFor { fx.hub.askSend.value.failed != null }
        assertTrue(fx.hub.askSend.value.failed!!.startsWith("Mordin no longer waits"))
        assertEquals(typed, fx.hub.codexDraft.value)
    }

    @Test fun askSomethingNewIsTheOtherWayOut() {
        box("Which lock is this")
        rule.onNodeWithText("Answer to Mordin").performClick()
        rule.onNodeWithText("Ask something new").assertIsDisplayed()
        rule.onNodeWithContentDescription("Send").performClick()
        waitFor { "/api/paste" in asked }
        assertEquals("waiting", stored().str("state"))
    }
}
