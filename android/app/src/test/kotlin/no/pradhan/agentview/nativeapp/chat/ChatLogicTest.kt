package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.lastReplyAt
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.FilePath
import org.junit.Assert.assertEquals
import org.junit.Test

class ChatLogicTest {
    @Test fun fileLinkFindsItsChatBySessionAfterARestart() {
        val panels = ChatPanels()
        panels.openFile("a.md", null, "c2", "s2")
        val f = panels.file!!
        assertEquals(
            "c2",
            fileChat(f, listOf(LiveChat("c1", sessionId = "s1"), LiveChat("c2", sessionId = "s2")), "c1")
        )
        assertEquals(
            "c7",
            fileChat(f, listOf(LiveChat("c6", sessionId = "s1"), LiveChat("c7", sessionId = "s2")), "c6")
        )
        assertEquals("c2", fileChat(f, listOf(LiveChat("c6", sessionId = "s1")), "c6"))
        assertEquals("c6", fileChat(FilePath("a.md"), emptyList(), "c6"))
    }

    @Test fun lastReplyAtSkipsSubagentAndEmptyReplies() {
        val events = listOf(
            ChatEvent("1", "assistant", text = "Done", at = 1000),
            ChatEvent("2", "assistant", text = "From an agent", at = 2000, parent = "t"),
            ChatEvent("3", "assistant", text = " ", at = 3000),
        )
        assertEquals(1000L, lastReplyAt(events))
        assertEquals(null, lastReplyAt(listOf(ChatEvent("1", "user", text = "Hi", at = 1000))))
    }
}
