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
}
