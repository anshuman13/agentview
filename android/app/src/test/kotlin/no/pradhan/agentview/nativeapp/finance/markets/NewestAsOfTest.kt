package no.pradhan.agentview.nativeapp.finance.markets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NewestAsOfTest {
    @Test fun marketsAsOfIsTheNewestKnownTime() {
        assertEquals(5L, newestAsOf(listOf(null, 2L, 5L)))
        assertNull(newestAsOf(listOf(null, null)))
    }
}
