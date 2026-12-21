package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class UsageLogicTest {
    private val fixture = Json.parseToJsonElement(File("../../shared/fixtures/usage.json").readText()).jsonObject

    @Test fun sharedFixture() {
        val now = fixture.getValue("now").jsonPrimitive.long
        val report = parseUsage(fixture.getValue("report").toString())
        val expected = fixture.getValue("expected").jsonArray.map { it.jsonObject }
        assertEquals(expected.map { it.getValue("account").jsonPrimitive.content }, report.accounts.map { it.account })
        for ((a, e) in report.accounts.zip(expected)) {
            val limits = e.getValue(
                "limits"
            ).jsonArray.map {
                it.jsonObject.let { o ->
                    LimitRow(
                        o.str("label"),
                        o.getValue("pct").jsonPrimitive.int,
                        o.str("text")
                    )
                }
            }
            assertEquals(a.account, limits, limitRows(a.latest, now))

            val peaks = e.getValue("peaks").jsonObject
            fun pts(k: String) = peaks.getValue(k).jsonArray.map {
                it.jsonObject.let { o -> ChartPoint(o.str("day"), o.getValue("value").jsonPrimitive.double) }
            }
            assertEquals(a.account, UsagePeaks(pts("fiveHour"), pts("week")), dayPeaks(a.series, now))

            val bars = e.getValue("bars").jsonArray.map {
                it.jsonObject.let { o ->
                    DayBar(
                        o.str("day"),
                        o.str("label"),
                        o.getValue("total").jsonPrimitive.long,
                        o.getValue("parts").jsonArray.map { p -> p.jsonPrimitive.double }
                    )
                }
            }
            assertEquals(a.account, bars, dayBars(a.days))

            val totals = e.getValue("totals").jsonObject
            assertEquals(
                a.account,
                TOKEN_KINDS.associateWith { totals.str(it) },
                tokenTotals(a.days).mapValues { tokens(it.value) }
            )
        }
    }

    @Test fun stripTextIsTheCloserLimit() {
        val at = { m: Long -> m * 60_000L }
        val latest = UsageLatest(fiveHour = UsageWindow(41.6, at(168)), week = UsageWindow(59.0, at(6120)))
        assertEquals("59% 4d 6h", stripText(latest, 0))
        assertEquals(listOf("5-hour 42% · resets in 2h 48m", "Weekly 59% · resets in 4d 6h"), limitFacts(latest, 0))
        assertEquals("12%", stripText(UsageLatest(fiveHour = UsageWindow(12.0)), 0))
        assertEquals("", stripText(null, 0))
    }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
}
