package no.pradhan.agentview.nativeapp.finance.personal

import no.pradhan.agentview.nativeapp.finance.markets.WorldRow
import no.pradhan.agentview.nativeapp.finance.markets.WorldSection
import no.pradhan.agentview.nativeapp.finance.markets.indexRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val TODAY = "2026-12-22"

// What Overview and Markets put first, and when a change may be shown.
class OverviewLogicTest {
    private fun stored(day: String, total: Double) = NetWorthSnapshot(day, 0.0, 0.0, 0.0, 0.0, total)
    private fun since(vararg s: NetWorthSnapshot, total: Double = 900.0) =
        changeSince(worthLine(s.toList(), total, TODAY), TODAY)

    @Test fun aChangeNeedsAnEarlierDay() {
        assertNull(since())
        assertNull(since(stored(TODAY, 500.0)))
        assertEquals("+400 since 2 Dec", since(stored("2026-12-02", 500.0)))
        assertEquals("-100 since 30 Nov 2025", since(stored(TODAY, 1.0), stored("2025-11-30", 1000.0)))
        assertEquals("No change since 2 Dec", since(stored("2026-12-02", 900.2)))
    }

    @Test fun theLineEndsInTheNumberOverIt() {
        val line = worthLine(listOf(stored(TODAY, 1.0), stored("2026-12-02", 500.0)), 900.0, TODAY)
        assertEquals(listOf("2026-12-02" to 500.0, TODAY to 900.0), line.map { it.day to it.value })
    }

    @Test fun aDebtHasNoPlaceInTheBar() {
        val data = PersonalData(
            mortgage = Mortgage(propertyValue = 100.0, balance = 150.0),
            cash = listOf(CashAccount("c1", balance = 75.0))
        )
        val page = PersonalPage(data, investments = 25.0)
        assertEquals(mapOf(WorthPart.Cash to 0.75f, WorthPart.Investments to 0.25f), worthShares(page))
        assertEquals(-50.0, WorthPart.Home.value(page))
        assertNull(WorthPart.Pension.value(page))
    }

    private fun index(key: String, last: Double? = 1.0) =
        WorldRow(key, status = if (last == null) "unavailable" else "ok", last = last)

    @Test fun indexesStartWithOneFromEachRegion() {
        val regions = listOf(
            WorldSection(listOf(index("us1", null), index("us2"), index("us3"))),
            WorldSection(listOf(index("asia1", null))),
            WorldSection(listOf(index("eu1"), index("eu2"), index("us3")))
        )
        assertEquals(listOf("us2", "eu1", "us3", "eu2", "us1", "asia1"), indexRows(regions).map { it.key })
    }
}
