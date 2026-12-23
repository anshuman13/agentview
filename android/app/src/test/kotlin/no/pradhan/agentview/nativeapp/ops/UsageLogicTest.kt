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
import org.junit.Assert.assertNull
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

    @Test fun nearLimitIsTheFullestFrom80() {
        fun account(name: String, day: Double, week: Double) =
            UsageAccount(name, name, UsageLatest(fiveHour = UsageWindow(day), week = UsageWindow(week)))
        assertNull(nearLimit(listOf(account("Codex", 79.4, 12.0)), 0))
        val both = listOf(account("Codex", 80.0, 12.0), account("Claude Work", 10.0, 83.6))
        assertEquals("Claude Work: weekly limit 84% used", nearLimit(both, 0))
        assertEquals("Codex: 5-hour limit 80% used", nearLimit(both.take(1), 0))
        val off = UsageAccount("a", "A", UsageLatest(extra = UsageExtra(pct = 100.0)))
        assertNull(nearLimit(listOf(off), 0))
    }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
}
