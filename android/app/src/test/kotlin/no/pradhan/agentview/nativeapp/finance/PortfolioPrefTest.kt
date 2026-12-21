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
