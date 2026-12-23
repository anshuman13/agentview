package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BottomBarLogicTest {
    @Test fun thePagesHaveTheBar() {
        for (route in listOf(null, "more/settings", "origin") + Tab.entries.map { it.route }) {
            assertTrue("$route", barShown(route, hidden = false))
        }
    }

    @Test fun aChatAndThePagesOverItHaveNoBar() {
        for (route in listOf(CHAT_ROUTE, "agent/{id}", "$SPEC_ROUTE?path={path}", "$DESIGN_ROUTE?chat={chat}")) {
            assertFalse(route, barShown(route, hidden = false))
        }
    }

    @Test fun aFullPageHidesTheBarOfItsTab() {
        for (tab in Tab.entries) assertFalse(tab.label, barShown(tab.route, hidden = true))
    }
}
