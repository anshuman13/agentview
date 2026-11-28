package no.pradhan.agentview.nativeapp.finance

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// The same cases as web/src/finance/charts.test.ts.
class ChartsTest {
    private val pts = listOf(ChartPoint("2026-01-01", 10.0), ChartPoint("2026-01-11", 20.0), ChartPoint("2026-01-21", 15.0))

    @Test fun scalesDaysByTimeAndValuesInto5To95() {
        val p = linePlot(listOf(ChartSeries("a", color = Color.Black, points = pts)))
        assertEquals(listOf("2026-01-01", "2026-01-11", "2026-01-21"), p.days)
        assertEquals(listOf(0f, 0.5f, 1f), p.days.map { p.x(it) })
        assertEquals(0.95f, p.y(10.0), 1e-6f)
        assertEquals(0.05f, p.y(20.0), 1e-6f)
    }

    @Test fun includesTheBaselineInTheValueRange() {
        assertEquals(0.0, linePlot(listOf(ChartSeries("a", color = Color.Black, points = pts)), 0.0).lo, 0.0)
    }

    @Test fun readsTheValueOnOrBeforeADay() {
        assertNull(valueOn(pts, "2025-12-31"))
        assertEquals(20.0, valueOn(pts, "2026-01-15")!!, 0.0)
    }

    @Test fun picksTheNearestDayToAPlotFraction() {
        assertEquals("2026-01-11", nearestDay(listOf("2026-01-01", "2026-01-11", "2026-01-21"), 0.4f))
        assertNull(nearestDay(emptyList(), 0.5f))
    }
}
