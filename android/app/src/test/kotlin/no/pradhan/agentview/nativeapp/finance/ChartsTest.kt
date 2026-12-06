package no.pradhan.agentview.nativeapp.finance

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// The same cases as web/src/finance/charts.test.ts.
class ChartsTest {
    private val pts =
        listOf(ChartPoint("2026-01-01", 10.0), ChartPoint("2026-01-11", 20.0), ChartPoint("2026-01-21", 15.0))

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

    @Test fun putsEqualPercentageMovesAtEqualHeightsOnLog() {
        val p =
            linePlot(
                listOf(
                    ChartSeries(
                        "a",
                        color = Color.Black,
                        points = listOf(
                            ChartPoint("2026-01-01", 10.0),
                            ChartPoint("2026-01-02", 100.0),
                            ChartPoint("2026-01-03", 1000.0)
                        )
                    )
                ),
                log = true
            )
        assertEquals(0.95f, p.y(10.0), 1e-6f)
        assertEquals(0.5f, p.y(100.0), 1e-6f)
        assertEquals(0.05f, p.y(1000.0), 1e-6f)
        assertEquals(listOf(10.0, 1000.0), listOf(p.lo, p.hi))
    }

    @Test fun staysLinearOnLogWhenAValueIsNotPositive() {
        val p =
            linePlot(
                listOf(
                    ChartSeries(
                        "a",
                        color = Color.Black,
                        points = listOf(
                            ChartPoint("2026-01-01", 0.0),
                            ChartPoint("2026-01-02", 10.0),
                            ChartPoint("2026-01-03", 20.0)
                        )
                    )
                ),
                log = true
            )
        assertEquals(0.5f, p.y(10.0), 1e-6f)
    }

    @Test fun spreadsEndLabelsApartWithinThePlotInInputOrder() {
        listOf(
            listOf(0.81f, 0.55f, 0.68f) to spreadLabels(listOf(0.60f, 0.55f, 0.58f), 0.13f, 1f),
            listOf(1f, 0.87f) to spreadLabels(listOf(0.98f, 0.95f), 0.13f, 1f),
            listOf(0.1f, 0.5f) to spreadLabels(listOf(0.1f, 0.5f), 0.13f, 1f)
        ).forEach { (want, got) ->
            want.zip(got).forEach { (a, b) -> assertEquals(a, b, 1e-5f) }
        }
    }

    @Test fun readsTheValueOnOrBeforeADay() {
        assertNull(valueOn(pts, "2025-12-31"))
        assertEquals(20.0, valueOn(pts, "2026-01-15")!!, 0.0)
    }

    @Test fun picksTheNearestDayToAPlotFraction() {
        assertEquals("2026-01-11", nearestDay(listOf("2026-01-01", "2026-01-11", "2026-01-21"), 0.4f))
        assertNull(nearestDay(emptyList(), 0.5f))
    }

    @Test fun labelsATileBySizeAndNeverCutsTheText() {
        assertEquals("full", tileLabel(60.0, 40.0, "AAPL", "+1,20%"))
        assertEquals("symbol", tileLabel(60.0, 30.0, "AAPL", "+1,20%"))
        assertEquals("symbol", tileLabel(40.0, 20.0, "AAPL", "+1,20%"))
        assertEquals("none", tileLabel(31.0, 40.0, "V", "+1,20%"))
        assertEquals("none", tileLabel(40.0, 40.0, "600519", "+1,20%"))
    }

    @Test fun laysHeatTilesOut2ApartAndFlushBiggestFirstWithoutUnsized() {
        fun tile(key: String, value: Double) = HeatTile(key, value, key, "+1,00%", 1, key)
        val rects = heatLayout(listOf(tile("B", 1.0), tile("A", 3.0), tile("C", 0.0)), 400.0, 200.0)
        assertEquals(listOf("A", "B"), rects.map { it.key })
        val (a, b) = rects
        assertEquals(listOf(0.0, 0.0, 200.0), listOf(a.x, a.y, a.h))
        assertEquals(2.0, b.x - (a.x + a.w), 0.01)
        assertEquals(400.0, b.x + b.w, 0.01)
        assertEquals(3.0, a.w / b.w, 0.05)
        assertEquals("full", a.label)
    }
}
