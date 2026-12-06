package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class UsageLogicTest {
    private val fixture = Json.parseToJsonElement(File("../../shared/fixtures/usage.json").readText()).jsonObject

    @Test fun smallBarPartsGetAMinimumFromTheTallestPart() {
        // 100 tall: a 0.5 part is raised to 4 and the tallest gives the 3.5, so the bar stays 100 tall.
        assertEquals(listOf(4.0, 0.0, 86.5, 9.5), segmentHeights(listOf(0.5, 0.0, 90.0, 9.5), 4.0))
        assertEquals(listOf(10.0, 20.0), segmentHeights(listOf(10.0, 20.0), 4.0))
        // Too short to lend: left as it is.
        assertEquals(listOf(1.0, 2.0), segmentHeights(listOf(1.0, 2.0), 4.0))
    }

    @Test fun chartsSummariseTheirValuesForTalkBack() {
        val lines = UsageLines(listOf(UsagePt(0.0, 10.0), UsagePt(1.0, 42.4)), listOf(UsagePt(1.0, 61.6)))
        assertEquals("5-hour and weekly use over the last 7 days, now 5-hour 42%, weekly 62%", linesSummary(lines))
        val days = listOf(
            UsageDay("2026-11-07", input = 1_200, output = 300, cacheWrite = 0, cacheRead = 2_000_000),
            UsageDay("2026-12-06", input = 800, output = 200, cacheWrite = 5_000, cacheRead = 1_500_000)
        )
        assertEquals(
            "Tokens per day from 7 Nov to 6 Dec: Input 2k, Output 500, Cache write 5k, Cache read 3.5M",
            barsSummary(days)
        )
    }

    @Test fun axisEndsNameTheDayAndMonth() {
        assertEquals("7 Nov", axisDay("2026-11-07"))
        assertEquals("", axisDay(null))
        assertEquals("soon", axisDay("soon"))
    }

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

            val lines = e.getValue("lines").jsonObject
            fun pts(k: String) = lines.getValue(
                k
            ).jsonArray.map {
                it.jsonObject.let { o ->
                    UsagePt(
                        o.getValue("x").jsonPrimitive.double,
                        o.getValue("y").jsonPrimitive.double
                    )
                }
            }
            assertEquals(a.account, UsageLines(pts("fiveHour"), pts("week")), seriesLines(a.series, now))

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

    @Test fun resetTextShort() {
        assertEquals("resets in 5m", resetText(5 * 60_000L, 0))
        assertEquals("resets in 0m", resetText(0, 60_000))
        assertEquals("", resetText(null, 0))
    }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
}
