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
        PortfolioPref(kv).apply {
            set(false)
            assertFalse(shown.value)
        }
        assertNull(kv.map[PORTFOLIO_PREF])
        kv.map[PORTFOLIO_PREF] = "yes"
        assertFalse(PortfolioPref(kv).shown.value)
    }

    @Test fun priceScaleStartsLinearAndRemembersLog() {
        val kv = FakeKv()
        assertFalse(ScalePref(kv).log.value)
        ScalePref(kv).set(true)
        assertEquals("log", kv.map[SCALE_PREF])
        assertTrue(ScalePref(kv).log.value)
        ScalePref(kv).apply {
            set(false)
            assertFalse(log.value)
        }
        assertNull(kv.map[SCALE_PREF])
    }

    @Test fun companiesViewStartsHeatmapAndRemembersTable() {
        val kv = FakeKv()
        assertEquals("heatmap", CompaniesPref(kv).view.value)
        CompaniesPref(kv).set("table")
        assertEquals("table", kv.map[COMPANIES_PREF])
        assertEquals("table", CompaniesPref(kv).view.value)
        CompaniesPref(kv).apply {
            set("heatmap")
            assertEquals("heatmap", view.value)
        }
        assertNull(kv.map[COMPANIES_PREF])
    }

    @Test fun marketsStartClosedAndRememberRegionAndFolds() {
        val kv = FakeKv()
        assertEquals(MarketsLook(), MarketsPref(kv).look.value)
        MarketsPref(kv).apply {
            region("Europe")
            toggle("movers")
        }
        assertEquals(MarketsLook("Europe", setOf("movers")), MarketsPref(kv).look.value)
        MarketsPref(kv).toggle("movers")
        assertNull(kv.map[OPEN_PREF + "movers"])
        assertEquals(emptySet<String>(), MarketsPref(kv).look.value.open)
    }

    @Test fun marketsAsOfIsTheNewestAndASectionOnlyNamesATimeAnHourOff() {
        val hour = 3_600_000L
        assertEquals(5 * hour, newestAsOf(listOf(null, 2 * hour, 5 * hour)))
        assertNull(newestAsOf(listOf(null, null)))
        assertFalse(ownAsOf(5 * hour, 4 * hour))
        assertTrue(ownAsOf(5 * hour, 4 * hour - 1))
        assertFalse(ownAsOf(null, hour))
        assertFalse(ownAsOf(hour, null))
    }
}
