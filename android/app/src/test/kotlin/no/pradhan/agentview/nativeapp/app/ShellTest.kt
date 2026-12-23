package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.CODEX_TABS
import no.pradhan.agentview.nativeapp.codex.CodexPage
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.rootOf
import no.pradhan.agentview.nativeapp.codex.tabOf
import no.pradhan.agentview.nativeapp.net.OfflineEvent
import no.pradhan.agentview.nativeapp.net.OfflineState
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.offlineBanner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShellTest {
    @Test fun offlineBannerWaitsBeforeShowing() {
        assertEquals(OfflineState.Pending, offlineBanner(OfflineState.Hidden, OfflineEvent.Down))
        assertEquals(OfflineState.Shown, offlineBanner(OfflineState.Pending, OfflineEvent.Elapsed))
        assertEquals(OfflineState.Hidden, offlineBanner(OfflineState.Hidden, OfflineEvent.Elapsed))
        assertEquals(OfflineState.Shown, offlineBanner(OfflineState.Shown, OfflineEvent.Down))
        assertEquals(OfflineState.Hidden, offlineBanner(OfflineState.Shown, OfflineEvent.Up))
        assertEquals(OfflineState.Hidden, offlineBanner(OfflineState.Pending, OfflineEvent.Up))
    }

    @Test fun parsesDeepLinks() {
        assertEquals(DeepLink(view = "github"), parseDeepLink("agentview://open?view=github"))
        assertEquals(DeepLink(chat = "a b"), parseDeepLink("agentview://open?chat=a%20b&beside=x"))
        assertEquals(DeepLink(session = "s1", page = "deploy"), parseDeepLink("http://h:7777/?session=s1&page=deploy"))
        assertEquals(DeepLink(chat = "c", slug = "s"), parseDeepLink("agentview://open?chat=c&slug=s&page=nope"))
        assertEquals(
            DeepLink(page = "finance", symbol = "NVDA"),
            parseDeepLink("agentview://open?page=finance&symbol=nvda")
        )
        assertEquals(
            DeepLink(page = "finance", financeView = "markets"),
            parseDeepLink("agentview://open?page=finance&view=watchlist")
        )
        assertEquals(
            DeepLink(page = "finance", financeView = "portfolio"),
            parseDeepLink("agentview://open?page=finance&view=portfolio")
        )
        assertEquals(
            DeepLink(page = "finance", financeView = "overview"),
            parseDeepLink("agentview://open?page=finance&view=personal")
        )
        assertEquals(DeepLink(page = "finance"), parseDeepLink("agentview://open?page=finance&view=other"))
        assertEquals(
            DeepLink(page = "finance", symbol = "VIX.CBOE"),
            parseDeepLink("agentview://open?page=finance&symbol=VIX.CBOE")
        )
        assertEquals(
            DeepLink(page = "finance", symbol = "SPY", financeView = "markets"),
            parseDeepLink("http://h:7777/?page=finance&view=watchlist&symbol=SPY")
        )
        assertEquals(
            DeepLink(view = "watchlist", page = "travel"),
            parseDeepLink("agentview://open?page=travel&view=watchlist&symbol=X")
        )
        assertEquals("more/finance", routeFor(DeepLink(page = "finance", symbol = "NVDA")))
        assertNull(parseDeepLink("agentview://open?page=nope"))
        assertNull(parseDeepLink("agentview://open"))
        assertNull(parseDeepLink(null))
    }

    // Notifications, the waiting widget, the shortcuts (pinned ones too) and Share use these links.
    @Test fun oldLinksOpenWhatTheyDid() {
        val opens = mapOf(
            "view=assistant" to "assistant",
            "action=add-task" to "assistant",
            "action=new-chat" to "chat",
            "view=chats" to "sessions",
            "view=sessions" to "sessions",
            "view=agents" to "chat",
            "view=explorer" to "more/files",
            "view=changes" to "more/changes",
            "view=github" to "more/github",
            "chat=c" to "chat",
            "session=s" to "chat",
            "view=design&chat=c" to "chat",
            "page=finance&symbol=NVDA" to "more/finance",
            "page=sketches&slug=a.html" to "more/sketches",
            "view=zzz" to null
        ) + PAGE_IDS.associate { "page=$it" to "more/$it" }
        for ((query, route) in opens) {
            assertEquals(query, route, parseDeepLink("agentview://open?$query")?.let(::routeFor))
        }
        assertEquals("sessions", parseDeepLink(SESSIONS_LINK)?.let(::routeFor))
        assertEquals("chat", parseDeepLink(chatLink("a b"))?.let(::routeFor))
        assertEquals("chat", parseDeepLink(designLink("a b"))?.let(::routeFor))
    }

    @Test fun everyMordinTabHasItsOwnPage() {
        assertEquals(listOf("overview", "tasks", "meetings"), CODEX_TABS.map { rootOf(it).key })
        for (tab in CODEX_TABS) assertEquals(tab, tabOf(rootOf(tab)))
        assertNull(tabOf(CodexPage.Board))
        assertNull(tabOf(CodexPage.Extra("wiki")))
    }
}
