package no.pradhan.agentview.nativeapp.chat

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
}
