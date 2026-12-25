package no.pradhan.agentview.nativeapp.app.hub

import android.os.Looper
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class OutboxMacTest {
    private val stream = mapOf("/api/events" to "data: {\"type\":\"live\",\"chats\":[]}\n\n")

    @Test fun aMessageWrittenWhileAMacWasAwayWaitsForThatMac() {
        val other = ChatFixture(stream, readOnly = false)
        val own = ChatFixture(stream, readOnly = false)
        try {
            val hub = own.hub
            val home = hub.origin.value
            own.show(emptyList())
            hub._connected.value = false
            hub.submit("first", false) {}
            hub.submit("second", false) {}

            hub.saveOrigin(other.hub.origin.value)
            hub.store.show(CHAT)
            hub.submit("for the other", false) {}
            // It goes straight out when the other Mac has connected by now.
            waitFor { other.sent.isNotEmpty() && hub.outbox.items.value.none { it.text == "for the other" } }
            assertTrue("for the other" in other.sent.first())
            assertEquals(1, other.sent.size)
            assertEquals(listOf("first", "second"), hub.outbox.items.value.map { it.text })

            hub.saveOrigin(home)
            waitFor { hub.outbox.items.value.isEmpty() }
            assertEquals(listOf(true, false), own.sent.map { "\"first\"" in it })
            assertTrue("\"second\"" in own.sent.last())
            assertEquals(1, other.sent.size)
        } finally {
            own.close()
            other.close()
        }
    }

    private fun waitFor(done: () -> Boolean) {
        val end = System.currentTimeMillis() + WAIT_MS
        while (!done() && System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
        assertTrue(done())
    }
}

private const val WAIT_MS = 10_000L
