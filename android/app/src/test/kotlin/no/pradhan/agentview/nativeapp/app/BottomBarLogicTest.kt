package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.tasks.OLD_ROUTE
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BottomBarLogicTest {
    @Test fun thePagesHaveTheBar() {
        for (route in listOf("more/settings", ORIGIN_ROUTE, "meeting:m") + Tab.entries.map { it.route }) {
            assertTrue(route, barShown(route, hidden = false))
        }
    }

    @Test fun aChatWithThePagesOverItAndATaskHaveNoBar() {
        for (route in listOf(CHAT_ROUTE, AGENT_ROUTE, SPEC_ROUTE, DESIGN_ROUTE, NEW_CARD, "card:work:a", OLD_ROUTE)) {
            assertFalse(route, barShown(route, hidden = false))
        }
    }

    @Test fun aFullPageHidesTheBarOfItsTab() {
        for (tab in Tab.entries) assertFalse(tab.label, barShown(tab.route, hidden = true))
    }
}
