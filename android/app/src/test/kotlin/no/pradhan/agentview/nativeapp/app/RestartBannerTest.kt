package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.net.RestartWait
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.parseMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RestartBannerTest {
    @Test fun textNamesTheChatsARestartWaitsOn() {
        assertEquals("Restarting AgentView when the agent finishes", restartText(null, 1))
        assertEquals("Restarting AgentView when 3 chats finish", restartText(null, 3))
        assertEquals("Restarting AgentView", restartText(emptyList(), 2))
        assertEquals(
            "Restart waits for 1 chat: Fix (turn running)",
            restartText(listOf(RestartWait("a", "Fix", "turn running")), 0)
        )
        assertEquals(
            "Restart waits for 2 chats: Fix (turn running), Build (waiting for approval)",
            restartText(
                listOf(RestartWait("a", "Fix", "turn running"), RestartWait("b", "Build", "waiting for approval")),
                0
            ),
        )
    }

    @Test fun parsesRestartMessages() {
        val m = parseMessage(
            """{"type":"restarting","waitingOn":[{"id":"a","title":"Fix","why":"background agent"}]}"""
        ) as ServerMessage.Restarting
        assertEquals(listOf(RestartWait("a", "Fix", "background agent")), m.waitingOn)
        assertNull((parseMessage("""{"type":"restarting"}""") as ServerMessage.Restarting).waitingOn)
        assertEquals(
            "Restart cancelled",
            (
                parseMessage(
                    """{"type":"restart_cancelled","text":"Restart cancelled"}"""
                ) as ServerMessage.RestartCancelled
                ).text
        )
    }
}
