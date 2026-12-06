package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.atRisk
import no.pradhan.agentview.nativeapp.codex.overview.briefBullets
import no.pradhan.agentview.nativeapp.codex.overview.goalAtRisk
import no.pradhan.agentview.nativeapp.codex.overview.needsList
import no.pradhan.agentview.nativeapp.codex.overview.needsView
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

    private fun chat(id: String, waiting: Int = 1) = Row(
        "chats",
        id,
        WORK,
        f = mapOf(
            "name" to JsonPrimitive(id),
            "kind" to JsonPrimitive("dm"),
            "waiting" to JsonPrimitive(waiting),
            "last_at" to JsonPrimitive(NOW)
        )
    )
    private fun brief(text: String, toAt: Long = NOW) = Row(
        "briefs",
        "b",
        WORK,
        f = mapOf("kind" to JsonPrimitive("slack"), "text" to JsonPrimitive(text), "to_at" to JsonPrimitive(toAt))
    )

    @Test fun onlyLiveOpenWorkCounts() {
        val yesterday = ms(6, 9)
        val items = listOf(
            item("late", "open", yesterday),
            item("done", "done", yesterday),
            item("dismissed", "dismissed", yesterday),
            item("gone", "open", yesterday).copy(deleted = true),
            item(
                "snoozed",
                "suggested",
                null,
                WORK,
                "source" to "slack",
                "tags" to "needs-you",
                "snoozed_until" to NOW + 1000
            ),
            item("said:1", "suggested", null, WORK, "source" to "slack", "tags" to "needs-you"),
            item("ask", "suggested"),
            item("draft", "suggested", null, WORK, "source" to "slack", "draft" to "ok"),
        )
        val st = CodexState(items = items, chats = listOf(chat("a"), chat("b", 0), chat("c").copy(deleted = true)))
        assertEquals(listOf("Dm"), needsList(st, null, NOW).map { it::class.simpleName })
        assertEquals(2, needsView(st, null, NOW).total)
    }

    @Test fun hiddenDmsAndBriefBulletsCount() {
        val st = CodexState(
            chats = listOf(chat("a"), chat("b")),
            briefs = listOf(
                brief(
                    "**Needs you**\n- [Plan](https://x.test/1): Do it now. Later.\n  - sub\n- **Bold**: " +
                        "why\n\n**Decided**\n- [Other](https://x.test/2): no"
                )
            )
        )
        assertEquals(4, needsView(st, null, NOW).total)
        val hidden = st.copy(
            chats = listOf(chat("a", 0), chat("b")),
            briefs = listOf(edited(st.briefs[0], mapOf("dismissed" to "https://x.test/1"), NOW))
        )
        assertEquals(2, needsView(hidden, null, NOW).total)
        assertEquals("Do it now.", briefBullets((st.briefs[0].str("text"))!!)[0].why)
    }

    @Test fun aBulletWithATrackedTaskAddsNothing() {
        val st = CodexState(briefs = listOf(brief("**Needs you**\n- [Plan](https://x.test/1): Do it now.")))
        assertEquals(1, needsView(st, null, NOW).total)
        val tracked = st.copy(items = listOf(item("t", "dismissed", null, WORK, "source_url" to "https://x.test/1")))
        assertEquals(0, needsView(tracked, null, NOW).total)
        val gone = st.copy(
            items = listOf(item("t", "done", null, WORK, "source_url" to "https://x.test/1").copy(deleted = true))
        )
        assertEquals(1, needsView(gone, null, NOW).total)
    }

    @Test fun aSlackSummaryOlderThanThreeDaysAddsNothing() {
        val st = CodexState(
            briefs = listOf(brief("**Needs you**\n- [Plan](https://x.test/1): Do it now.", NOW - 4 * DAY_MS))
        )
        assertEquals(0, needsView(st, null, NOW).total)
    }

    @Test fun overdueAtRiskAndSuggestedPromisesAreNotNeedsYou() {
        val mon = ms(9, 10)
        val big = item(
            "big",
            "open",
            ms(9, 11)
        ).copy(f = item("big", "open", ms(9, 11)).f + ("title" to JsonPrimitive("Write ~3h")))
        val st = CodexState(
            items = listOf(
                big,
                item("late", "open", ms(6, 9)),
                item("said:gmail:1", "suggested", null, WORK, "source" to "gmail")
            )
        )
        assertEquals(0, needsView(st, null, mon).total)
        assertEquals(1, needsView(st.copy(chats = listOf(chat("a"))), null, mon).total)
    }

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

    @Test fun goalAtRiskReadsTheEstimateFromTheShownTitle() {
        val goal = item("g", "goal")
        val draft = item("d", "open", null, WORK, "goal" to "g", "title" to null, "text" to "Draft ~4h")
        assertEquals(true, goalAtRisk(listOf(goal, draft), goal, 120))
        assertEquals(
            false,
            goalAtRisk(
                listOf(goal, item("d", "open", null, WORK, "goal" to "g", "title" to null, "text" to "Draft")),
                goal,
                120
            )
        )
    }

    @Test fun atRiskTasksStayInTheTodayList() {
        val mon = ms(9, 10)
        val big = item(
            "big",
            "open",
            ms(9, 11)
        ).copy(f = item("big", "open", ms(9, 11)).f + ("title" to JsonPrimitive("Write ~3h")))
        val t = overviewToday(split(listOf(big), null, mon), emptyList(), mon)
        assertEquals(big.key, t.upNextTask!!.key)
    }
}
