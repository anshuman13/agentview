package no.pradhan.agentview.nativeapp.chat.running

import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import org.junit.Assert.assertEquals
import org.junit.Test

class RunningLogicTest {
    private val me = LiveChat("me", sessionId = "s-me")

    @Test fun theAgentsAreThoseOfTheLiveChat() {
        val work = runningWork(me.copy(agentList = listOf(LiveAgent("a", "Read the docs", startedAt = 7))))
        assertEquals(listOf(RunningAgent("a", "Working", 7)), work.agents)
    }

    @Test fun aBuildOrSideChatThatAsksCountsHereAndNotAmongTheOthers() {
        val asks = LiveChat("b1", running = true, pending = 1)
        val work = runningWork(me, chats = listOf(me, asks), children = listOf(asks))
        assertEquals(listOf(true, false), listOf(work.needsHere, work.needsElsewhere))
        assertEquals("", work.elsewhere)
    }

    @Test fun anotherChatThatNeedsYouGoesBeforeTheRunningOnes() {
        val running = LiveChat("a", running = true)
        val asks = LiveChat("b", running = true, pending = 1)
        fun elsewhere(vararg chats: LiveChat) = runningWork(me, listOf(me) + chats)
        assertEquals("1 chat running", elsewhere(running).elsewhere)
        assertEquals("1 needs you", elsewhere(running, asks).elsewhere)
        assertEquals("2 need you", elsewhere(asks, asks.copy(id = "c")).elsewhere)
        assertEquals(listOf(true, false), listOf(elsewhere(asks), elsewhere(running)).map { it.needsElsewhere })
    }
}
