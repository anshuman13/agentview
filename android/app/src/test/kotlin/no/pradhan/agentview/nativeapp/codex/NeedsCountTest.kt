package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.atRisk
import no.pradhan.agentview.nativeapp.codex.overview.overviewToday
import no.pradhan.agentview.nativeapp.codex.overview.riskNotes
import no.pradhan.agentview.nativeapp.codex.tasks.split
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

private fun ms(d: Int, h: Int) = ZonedDateTime.of(2026, 11, d, h, 0, 0, 0, ZoneId.of("UTC")).toInstant().toEpochMilli()

class NeedsCountTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun aTaskThatCannotFitBeforeItsDueTimeIsAtRisk() {
        val mon = ms(9, 10)
        val big = item(
            "big",
            "open",
            ms(9, 11)
        ).copy(f = item("big", "open", ms(9, 11)).f + ("title" to JsonPrimitive("Write ~3h")))
        val st = CodexState(
            items = listOf(
                big,
                item("fine", "open", ms(10, 17)).copy(f = item("x").f + ("at" to JsonPrimitive(ms(10, 17))))
            )
        )
        assertEquals(
            mapOf(big.key to "At risk · due ${whenText(ms(9, 11), mon)} · 2h short"),
            riskNotes(split(st.items, null, mon), emptyList(), null, mon)
        )
        assertEquals(
            emptyMap<String, String>(),
            riskNotes(split(st.items, null, ms(7, 10)), emptyList(), null, ms(7, 10))
        )
    }

    @Test fun atRiskReadsTheEstimateFromTheShownTitle() {
        val memo = item("memo", "open", ms(9, 17), WORK, "title" to null, "text" to "Draft the Q3 memo ~4h")
        assertEquals(listOf(memo.key), atRisk(listOf(memo to ms(9, 17)), emptyList(), ms(9, 16)).map { it.first.key })
    }

    @Test fun atRiskTasksStayInTheTodayList() {
        val mon = ms(9, 10)
        val big = item(
            "big",
            "open",
            ms(9, 11)
        ).copy(f = item("big", "open", ms(9, 11)).f + ("title" to JsonPrimitive("Write ~3h")))
        val t = overviewToday(split(listOf(big), null, mon), emptyList(), mon)
        assertEquals(listOf(big.key), t.todo.map { it.key })
    }
}
