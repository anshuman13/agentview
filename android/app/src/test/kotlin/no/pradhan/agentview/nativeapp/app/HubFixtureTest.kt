package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.app.hub.fixtureMessages
import no.pradhan.agentview.nativeapp.app.hub.withFixture
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HubFixtureTest {
    @Test fun readsOneMessageOrAnArray() {
        val init = fixtureMessages("""{"type":"init","state":{"session":{"id":"fx"},"events":[]}}""")
        assertEquals("fx", (init.single() as ServerMessage.Init).chatId)
        val chunks = fixtureMessages(
            """[{"type":"append","id":"a","offset":0,"text":"hi"},{"type":"append","id":"a","offset":2,"text":"!"}]"""
        )
        assertEquals(2, chunks.size)
        assertTrue(chunks.all { it is ServerMessage.Append })
    }

    @Test fun dropsServerMessagesWhileTheFixtureIsShown() {
        assertNull(withFixture(ServerMessage.Error("x"), LiveChat("fx"), "fx"))
    }
}
