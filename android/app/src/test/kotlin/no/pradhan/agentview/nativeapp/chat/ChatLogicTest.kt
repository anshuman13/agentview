package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.app.hub.fileRoute
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.lastReplyAt
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.chatScoped
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ui.FilePath
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class ChatLogicTest {
    private fun loaded(
        id: String
    ) = Agent(
        id,
        Item.Agent(
            id,
            ChatEvent(id, "tool_use", name = "Agent"),
            null,
            true,
            null,
            emptyList()
        ),
        null, "Loaded", "", null, "", "running", 0, null, "", 0
    )

    @Test fun agentChipShowsTheCountOnlyWhenTheLineDoesNot() {
        assertEquals("Agents", agentChipLabel(2, "Running · 2 agents"))
        assertEquals("Agents", agentChipLabel(1, "Running · 1 agent"))
        assertEquals("2 agents", agentChipLabel(2, "Writing the spec"))
        assertEquals("12 agents", agentChipLabel(12, "Running · 2 agents"))
        assertEquals("Run", agentChipLabel(0, "Idle"))
    }

    @Test fun unseenAgentsAreTheRunningOnesNotLoaded() {
        val a = LiveAgent("a", "Search the docs", startedAt = 1000)
        val b = LiveAgent("b")
        assertEquals(listOf(a, b), unseenAgents(listOf(a, b), emptyList()))
        assertEquals(listOf(b), unseenAgents(listOf(a, b), listOf(loaded("a"))))
        assertEquals(emptyList<LiveAgent>(), unseenAgents(emptyList(), listOf(loaded("a"))))
    }

    @Test fun agentsSheetShowsTheOpenAgentUntilBackOrClose() {
        val panels = ChatPanels()
        val list = listOf(loaded("a"), loaded("b"))
        panels.agents = true
        assertEquals(null, panels.shownAgent(list))
        panels.agent = "b"
        assertEquals("b", panels.shownAgent(list)?.id)
        assertEquals(null, panels.shownAgent(list.take(1)))
        panels.agent = null
        assertEquals(null, panels.shownAgent(list))
        assertEquals(true, panels.agents)
        panels.agent = "a"
        panels.closeAgents()
        assertEquals(false, panels.agents)
        assertEquals(null, panels.agent)
    }

    @Test fun fileLinkOpensThroughTheTranscriptsChat() {
        val panels = ChatPanels()
        panels.openFile(".claude/handoff/spec.md", 12, "c2")
        assertEquals(FilePath(".claude/handoff/spec.md", 12, "c2"), panels.file)
        val f = panels.file!!
        assertEquals("/api/file?path=.claude%2Fhandoff%2Fspec.md&chat=c2", chatScoped(fileRoute(f.path), f.chat!!))
        assertEquals("/api/file?path=%7E%2Fa.md", chatScoped(fileRoute("~/a.md"), ""))
    }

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

    @Test fun replyTimeIsAgoThenClockThenDay() {
        codexZone = ZoneId.of("UTC")
        val now = Instant.parse("2026-11-20T15:00:00Z").toEpochMilli()
        assertEquals("now", replyTime(now - 30_000, now))
        assertEquals("2m", replyTime(now - 120_000, now))
        assertEquals("12:00", replyTime(now - 3 * 3_600_000, now))
        assertEquals("19 Nov 14:20", replyTime(Instant.parse("2026-11-19T14:20:00Z").toEpochMilli(), now))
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
