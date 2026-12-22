package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.app.hub.RunningNote
import no.pradhan.agentview.nativeapp.app.hub.keptAsks
import no.pradhan.agentview.nativeapp.app.hub.knownAsk
import no.pradhan.agentview.nativeapp.app.hub.repostRunning
import no.pradhan.agentview.nativeapp.net.LiveChat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExtrasLogicTest {
    private fun chat(id: String, running: Boolean = false, pending: Int = 0, provider: String? = null) = LiveChat(
        id = id,
        title = "Fix tests",
        cwd = "/Users/me/agentview/",
        running = running,
        pending = pending,
        provider = provider
    )

    @Test fun runningNotesRepostOnChangeOrBeforeTheTimeout() {
        val notes = listOf(RunningNote("a", "Fix tests", "Working", 5L, 0))
        assertEquals(true, repostRunning(notes, null, 0L, 10L))
        assertEquals(false, repostRunning(notes, notes, 0L, 10L))
        assertEquals(true, repostRunning(notes, notes, 0L, RUNNING_TIMEOUT_MS / 3))
        // A disconnect clears the notes, which differ from the ones shown.
        assertEquals(true, repostRunning(emptyList(), notes, 0L, 10L))
    }

    @Test fun permissionIdIsFetchedAgainWhenTheRequestCountChanges() {
        val asks = mapOf("a" to (2 to "p1"), "b" to (1 to "p2"))
        val a2 = RunningNote("a", "Fix tests", "Working", 5L, 2)
        assertEquals("p1", knownAsk(asks, a2))
        assertNull(knownAsk(asks, a2.copy(pending = 1)))
        assertEquals(setOf("a"), keptAsks(asks, listOf(a2, RunningNote("b", "Fix tests", "Working", 5L, 0))).keys)
    }

    @Test fun mutedChatSkipsFinishedButNotApproval() {
        val muted = setOf("s1")
        assertEquals(
            emptyList<Notice>(),
            notices(
                listOf(chat("a", running = true).copy(sessionId = "s1")),
                listOf(chat("a").copy(sessionId = "s1")),
                muted = muted
            )
        )
        assertEquals(
            NoticeKind.Approval,
            notices(
                listOf(chat("a").copy(sessionId = "s1")),
                listOf(chat("a", pending = 1).copy(sessionId = "s1")),
                muted = muted
            ).single().kind
        )
    }

    @Test fun approvalWinsOverFinished() {
        assertEquals(
            NoticeKind.Approval,
            notices(listOf(chat("a", running = true)), listOf(chat("a", pending = 1))).single().kind
        )
    }

    @Test fun newChatsAndUnchangedChatsAreSilent() {
        assertEquals(emptyList<Notice>(), notices(emptyList(), listOf(chat("a", pending = 2))))
        assertEquals(emptyList<Notice>(), notices(listOf(chat("a", pending = 2)), listOf(chat("a", pending = 2))))
        assertEquals(emptyList<Notice>(), notices(listOf(chat("a", pending = 2)), listOf(chat("a", pending = 1))))
    }

    @Test fun chatLinkRoundTrips() {
        assertEquals("a b/1", parseDeepLink(chatLink("a b/1"))?.chat)
    }

    @Test fun aDesignLinkOpensOverItsChat() {
        val link = parseDeepLink(designLink("a b/1"))
        assertEquals(DESIGN_VIEW to "a b/1", link?.view to link?.chat)
        assertEquals(Tab.Chat.route, link?.let(::routeFor))
    }

    @Test fun sketchesLinkCarriesTheSlugAndBuildsPageIsIgnored() {
        assertEquals("login.html", parseDeepLink("agentview://open?page=sketches&slug=login.html")?.slug)
        assertNull(parseDeepLink("agentview://open?page=builds&slug=pink-door")?.page)
    }

    @Test fun shortcutActionsParse() {
        assertEquals(Shortcut.NEW_CHAT, parseDeepLink("agentview://open?action=new-chat")?.action)
        assertEquals(Shortcut.ADD_TASK, parseDeepLink("agentview://open?action=add-task")?.action)
        assertNull(parseDeepLink("agentview://open?action=other"))
        assertEquals(Tab.Chat.route, routeFor(DeepLink(action = Shortcut.NEW_CHAT)))
        assertEquals(Tab.Codex.route, routeFor(DeepLink(action = Shortcut.ADD_TASK)))
    }

    @Test fun linkOnlyShareBecomesATaskWithTheUrl() {
        assertEquals(ShareTask("https://a.dev/x", "", "https://a.dev/x"), shareTask(null, "https://a.dev/x"))
    }
}
