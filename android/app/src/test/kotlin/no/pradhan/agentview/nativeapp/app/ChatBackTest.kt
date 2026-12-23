package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertEquals
import org.junit.Test

class ChatBackTest {
    private val open = setOf("a", "b", "c", "build")

    private fun opened(way: ChatWay, id: String) = ChatFrom().opened(way, id)

    @Test fun fromSessionsHomeAndGoThroughBackIsTheirPage() {
        assertEquals(BackTo.Page, opened(ChatWay.Page, "a").back(open))
    }

    @Test fun fromANotificationBackIsSessions() {
        assertEquals(BackTo.Sessions, opened(ChatWay.Outside, "a").back(open))
    }

    @Test fun aNotificationForgetsWhereTheChatBeforeItCameFrom() {
        val from = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "b").opened(ChatWay.Outside, "c")
        assertEquals(BackTo.Sessions, from.back(open))
    }

    @Test fun theAppStartedAgainOnAChatGoesToSessions() {
        assertEquals(BackTo.Sessions, ChatFrom().back(open))
    }

    @Test fun fromTheRunningLineBackIsTheChatBeforeAndThenItsPage() {
        val there = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "b")
        assertEquals(BackTo.Chat("a"), there.back(open))
        assertEquals(BackTo.Page, there.opened(ChatWay.Step, "a").back(open))
    }

    @Test fun theChatBeforeIsKnownAfterTheAppStartedAgain() {
        assertEquals(BackTo.Chat("a"), ChatFrom().opened(ChatWay.Chat, "b", before = "a").back(open))
    }

    @Test fun aNewChatFromTheShortcutGoesToSessions() {
        assertEquals(BackTo.Sessions, ChatFrom().opened(ChatWay.Outside, null).opened(ChatWay.Chat, "a").back(open))
    }

    @Test fun aSwipeOnTheTitleAddsNoWayBack() {
        assertEquals(BackTo.Page, opened(ChatWay.Page, "a").opened(ChatWay.Step, "b").back(open))
    }

    @Test fun upFromABuildOpenedInItsChatLeavesTheChatsOwnWayBack() {
        val build = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "build")
        assertEquals(BackTo.Page, build.opened(ChatWay.Step, "a").back(open))
    }

    @Test fun twoChatsThatOpenEachOtherDoNotLoop() {
        val from = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "b").opened(ChatWay.Chat, "a")
        assertEquals(BackTo.Page, from.back(open))
    }

    @Test fun theSameChatAgainChangesNothing() {
        val from = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "b")
        assertEquals(from, from.opened(ChatWay.Chat, "b"))
    }

    @Test fun aClosedChatIsPassedOver() {
        val from = opened(ChatWay.Page, "a").opened(ChatWay.Chat, "b").opened(ChatWay.Chat, "c")
        assertEquals(BackTo.Chat("a"), from.back(setOf("a", "c")))
        assertEquals(BackTo.Page, from.back(setOf("c")))
    }
}
