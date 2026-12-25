package no.pradhan.agentview.nativeapp.sessions

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.ActionResult
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.NoticeOp
import no.pradhan.agentview.nativeapp.app.NoticeRemote
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.asked
import no.pradhan.agentview.nativeapp.app.runNoticeAction
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.composer.CardChat
import no.pradhan.agentview.nativeapp.chat.composer.LocalCardChat
import no.pradhan.agentview.nativeapp.chat.composer.PendingAsk
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.thread.Card
import no.pradhan.agentview.nativeapp.codex.thread.buttonsOf
import no.pradhan.agentview.nativeapp.codex.thread.cardWords
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.parsePending
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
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

// Every place asks for a permission with the same question and buttons (shared/fixtures/ask-words.json).
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class AskWordsTest {
    @get:Rule val rule = createComposeRule()

    private class Case(json: JsonObject) {
        val request = json.getValue("request").jsonObject
        val pending = parsePending(request)!!
        val question = request.getValue("title").jsonPrimitive.content
        val chat = words(json, "chat")
        val elsewhere = words(json, "elsewhere")
        val live = LiveChat("c", pending = 1, request = request)

        private fun words(json: JsonObject, key: String) =
            json.getValue(key).jsonArray.map { it.jsonPrimitive.content }
    }

    private val cases =
        Json.parseToJsonElement(File("../../shared/fixtures/ask-words.json").readText()).jsonArray
            .map { Case(it.jsonObject) }
    private val notice = Notice(NoticeKind.Approval, "c", "Claude needs you", "Fix")

    @Test fun aNotificationAsksTheSame() {
        val app: Application = RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val manager = app.getSystemService(NotificationManager::class.java)
        for (c in cases) {
            val n = asked(notice, listOf(c.pending))
            assertEquals(c.question, n.title)
            manager.cancelAll()
            Notifier(app).post(n)
            val buttons = manager.activeNotifications.single().notification.actions.map { "${it.title}" }
            assertEquals(c.elsewhere, buttons)
        }
    }

    // A notification from before an update can still have the button.
    @Test fun aDeleteIsNeverAllowedFromANotification() {
        val remote = object : NoticeRemote {
            val sent = mutableListOf<String>()
            override suspend fun pending(chat: String): List<Pending> = cases.map { it.pending }
            override suspend fun send(chat: String, body: String) { sent += body }
        }
        val press = { op: String ->
            runBlocking { runNoticeAction(remote, false, op, "c", requestId = "p2") }
        }
        assertTrue(press(NoticeOp.ALLOW) is ActionResult.Failed)
        assertTrue(remote.sent.isEmpty())
        assertEquals(ActionResult.Sent, press(NoticeOp.DENY))
    }

    @Test fun theChatListAndMordinAskTheSame() {
        for (c in cases) {
            val ask = c.live.rowAsk(false)!!
            assertEquals(c.elsewhere.first() == "Allow", ask.allow)
            assertEquals(c.question, c.live.askText())
            val card = Card.Waits(Need.Chat(c.live))
            assertEquals(c.elsewhere.toSet(), buttonsOf(card, false).map { it.label }.toSet())
            assertEquals(c.question, cardWords(card, 0, false) { null }.text?.lines()?.first())
        }
    }

    @Test fun aDeleteIsAllowedInItsChatAndOpenedFromAnother() {
        val fx = ChatFixture(readOnly = false)
        val delete = cases.single { it.elsewhere.first() == "Open" }
        rule.setContent {
            AgentViewTheme("light") {
                Column {
                    PendingAsk(delete.pending, "default", fx.hub)
                    CompositionLocalProvider(LocalCardChat provides CardChat("c") {}) {
                        PendingAsk(delete.pending, "", fx.hub)
                    }
                }
            }
        }
        rule.onAllNodesWithText(delete.question).assertCountEquals(2)
        rule.onAllNodesWithText(delete.chat.first()).assertCountEquals(1)
        rule.onNodeWithText("Open").assertExists()
        fx.close()
    }
}
