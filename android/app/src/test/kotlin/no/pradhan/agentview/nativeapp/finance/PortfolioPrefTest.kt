package no.pradhan.agentview.nativeapp.finance

import no.pradhan.agentview.nativeapp.net.FakeKv
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PortfolioPrefTest {
    @Test fun startsHiddenAndRemembersShown() {
        val kv = FakeKv()
        assertFalse(PortfolioPref(kv).shown.value)
        PortfolioPref(kv).set(true)
        assertEquals("shown", kv.map[PORTFOLIO_PREF])
        assertTrue(PortfolioPref(kv).shown.value)
        PortfolioPref(kv).apply { set(false); assertFalse(shown.value) }
        assertNull(kv.map[PORTFOLIO_PREF])
        kv.map[PORTFOLIO_PREF] = "yes"
        assertFalse(PortfolioPref(kv).shown.value)
    }

    @Test fun companiesViewStartsHeatmapAndRemembersTable() {
        val kv = FakeKv()
        assertEquals("heatmap", CompaniesPref(kv).view.value)
        CompaniesPref(kv).set("table")
        assertEquals("table", kv.map[COMPANIES_PREF])
        assertEquals("table", CompaniesPref(kv).view.value)
        CompaniesPref(kv).apply { set("heatmap"); assertEquals("heatmap", view.value) }
        assertNull(kv.map[COMPANIES_PREF])
    }
}
