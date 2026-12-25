package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FullLineTest {
    @get:Rule val rule = createComposeRule()

    @Test fun almostFullCases() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/almost-full.json").readText()).jsonArray
        for (case in cases.map { it.jsonObject }) {
            val session = Json.decodeFromJsonElement<SessionInfo>(case.getValue("session"))
            assertEquals("${case["name"]}", case.getValue("shown").jsonPrimitive.boolean, almostFull(session))
        }
    }

    @Test fun shortenIsOfferedFrom80PercentOn() {
        val fx = ChatFixture(readOnly = false)
        try {
            fx.show(emptyList())
            var session by mutableStateOf(SessionInfo(id = CHAT, context = 126_400, contextWindow = 200_000))
            rule.setContent { AgentViewTheme("light") { FullLine(fx.hub, session) } }
            rule.onNodeWithText("Shorten").assertDoesNotExist()
            session = session.copy(context = 128_000)
            rule.onNodeWithText("This chat is almost full").assertExists()
            rule.onNodeWithText("Shorten").performClick()
            rule.waitUntil(WAIT_MS) { fx.sent.any { "/compact" in it } }
        } finally {
            fx.close()
        }
    }

    private companion object {
        const val WAIT_MS = 5_000L
    }
}
