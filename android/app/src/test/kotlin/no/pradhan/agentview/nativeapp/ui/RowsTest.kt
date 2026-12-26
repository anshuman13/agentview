package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class RowsTest {
    @Test fun aGroupShowsItsFirstRowsUntilItIsOpened() {
        assertEquals(3, shownRows(8, open = false))
        assertEquals(8, shownRows(8, open = true))
        assertEquals(2, shownRows(2, open = false))
        assertEquals(8, shownRows(8, open = false, limit = Int.MAX_VALUE))
    }

    @Test fun buttonsAcrossAreAsWideAsEachOtherWhereTheirLabelsFit() {
        assertEquals(listOf(100, 100, 100), acrossWidths(listOf(60, 95, 90), 320, 10))
        assertEquals(listOf(70, 120, 110), acrossWidths(listOf(60, 120, 110), 320, 10))
        assertEquals(null, acrossWidths(listOf(100, 120, 110), 320, 10))
    }
}
