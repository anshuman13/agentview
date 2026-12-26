package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.overview.TODAY_ROUTE
import no.pradhan.agentview.nativeapp.codex.plan.PLAN_ROUTE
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
        val over = listOf(CHAT_ROUTE, PIECE_ROUTE, SPEC_ROUTE, DESIGN_ROUTE)
        for (route in over + listOf(NEW_CARD, "card:work:a", OLD_ROUTE, TODAY_ROUTE, PLAN_ROUTE)) {
            assertFalse(route, barShown(route, hidden = false))
        }
    }

    @Test fun aFullPageHidesTheBarOfItsTab() {
        for (tab in Tab.entries) assertFalse(tab.label, barShown(tab.route, hidden = true))
    }
}
