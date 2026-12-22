package no.pradhan.agentview.nativeapp.app.hub

import no.pradhan.agentview.nativeapp.app.showsChat
import no.pradhan.agentview.nativeapp.chat.StoreState
import no.pradhan.agentview.nativeapp.net.LiveChat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HubSeenTest {
    private val chat = LiveChat("c", sessionId = "s")

    @Test fun aChatIsReportedWhenItComesOnScreenAndWhenATurnEndsThere() {
        val read = OnScreen("s", unseen = false)
        val ended = OnScreen("s", unseen = true)
        assertTrue(reportsSeen(null, read))
        assertTrue(reportsSeen(read, ended))
        assertFalse(reportsSeen(ended, read))
        assertFalse(reportsSeen(read, null))
        assertTrue(reportsSeen(read, OnScreen("other", unseen = false)))
    }

    @Test fun onlyALoadedChatIsOnScreen() {
        val s = StoreState(live = listOf(chat.copy(unseen = true)), shownId = "c", settled = true)
        assertEquals(OnScreen("s", unseen = true), onScreen(s))
        assertNull(onScreen(s.copy(settled = false)))
        assertNull(onScreen(s.copy(shownId = "x")))
    }

    @Test fun homeAndSessionsShowNoChatOnAPhone() {
        assertEquals(
            listOf(true, false, false, false),
            listOf("chat", "sessions", "assistant", "agent/{id}").map { showsChat(it, twoPane = false) }
        )
        assertTrue(showsChat("sessions", twoPane = true))
    }
}
