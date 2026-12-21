package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.meetings.Pending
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
            DeepLink(page = "finance", financeView = "watchlist"),
            parseDeepLink("agentview://open?page=finance&view=watchlist")
        )
        assertEquals(
            DeepLink(page = "finance", financeView = "portfolio"),
            parseDeepLink("agentview://open?page=finance&view=portfolio")
        )
        assertEquals(
            DeepLink(page = "finance", financeView = "personal"),
            parseDeepLink("agentview://open?page=finance&view=personal")
        )
        assertEquals(DeepLink(page = "finance"), parseDeepLink("agentview://open?page=finance&view=other"))
        assertEquals(
            DeepLink(page = "finance", symbol = "VIX.CBOE"),
            parseDeepLink("agentview://open?page=finance&symbol=VIX.CBOE")
        )
        assertEquals(
            DeepLink(page = "finance", symbol = "SPY", financeView = "watchlist"),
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

    @Test fun routesDeepLinks() {
        assertEquals("chat", routeFor(DeepLink(chat = "c")))
        assertEquals("more/mcp", routeFor(DeepLink(page = "mcp")))
        assertEquals("sessions", routeFor(DeepLink(view = "chats")))
        assertEquals("more/github", routeFor(DeepLink(view = "github")))
        assertEquals("chat", routeFor(DeepLink(view = "agents")))
        assertNull(routeFor(DeepLink(view = "zzz")))
    }
}
