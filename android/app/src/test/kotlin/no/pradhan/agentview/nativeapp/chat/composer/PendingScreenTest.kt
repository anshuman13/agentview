package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.permissionCmd
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// The requests that wait in a chat show one at a time.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class PendingScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(readOnly = false)

    @After fun close() = fx.close()

    private fun command(n: Int) = Pending.Permission(
        "p$n",
        "Bash",
        "Can it run this command?",
        "",
        JsonObject(mapOf("command" to JsonPrimitive("bun run step$n"))),
        canAlwaysAllow = true,
        confirmFirst = false
    )

    private fun sent(n: Int) = fx.sent.count { "\"p$n\"" in it }

    @Test fun aDoubleClickAnswersOneOfSixRequests() {
        var pending by mutableStateOf((1..6).map(::command))
        rule.setContent { AgentViewTheme("light") { PendingList(pending, "default", fx.hub, "claude") } }
        rule.onAllNodesWithText("Allow").assertCountEquals(1)
        rule.onNodeWithText("5 more after this").assertExists()
        rule.mainClock.advanceTimeBy(GUARD_MS)

        rule.onNodeWithText("Allow").performClick()
        pending = pending.drop(1)
        rule.onNodeWithText("4 more after this").assertExists()
        rule.onNodeWithText("Allow").performClick()
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.waitUntil(WAIT_MS) { sent(1) == 1 }
        rule.onNodeWithText("Allow").performClick()
        rule.waitUntil(WAIT_MS) { sent(2) > 0 }
        assertTrue("${fx.sent}", sent(2) == 1 && fx.sent.size == 2)
    }

    @Test fun oneTapDeniesAndTheBoxCanAskWhy() {
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(command(1)), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Deny").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals(listOf(permissionCmd("p1", false)), fx.sent.toList())
        assertEquals(setOf(fx.hub.store.wanted), fx.hub.denied.value.keys)
    }

    private companion object {
        const val GUARD_MS = 600L
        const val WAIT_MS = 5_000L
    }
}
