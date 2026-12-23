package no.pradhan.agentview.nativeapp.codex.sheets

import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.item
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// What a task's page shows and offers. NOW is Saturday 7 November 2026, 10:30 UTC.
class TaskChoicesTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun labels(now: Long, profile: String = PERSONAL) = whenChoices(emptyList(), profile, now)
        .map { it.label }.filter { it != "Next free slot" }

    @Test fun theChoicesGoFromSoonToLate() =
        assertEquals(listOf("In 1 hour", "In 3 hours", "Tonight", "Tomorrow", "Next week"), labels(NOW))

    @Test fun tonightIsLeftOutFromSeven() {
        val seven = NOW + 8 * HOUR_MS + HOUR_MS / 2
        assertTrue("Tonight" in labels(seven - 1))
        assertEquals(listOf("In 1 hour", "In 3 hours", "Tomorrow", "Next week"), labels(seven))
        assertEquals(listOf("In 1 hour", "In 3 hours", "Tomorrow", "Next week"), labels(seven + HOUR_MS))
    }

    @Test fun tomorrowIsLeftOutWhenItIsAnotherDay() {
        assertFalse("Tomorrow" in labels(NOW, WORK))
        assertFalse("Tomorrow" in labels(NOW - DAY_MS, WORK))
        assertTrue("Tomorrow" in labels(NOW + 2 * DAY_MS, WORK))
    }

    @Test fun noTimeIsOfferedTwice() {
        val times = whenChoices(emptyList(), WORK, NOW).map { it.at }
        assertEquals(times.distinct(), times)
    }

    @Test fun onlyFactsWithAValueShow() {
        assertEquals(listOf(TaskFact.When), taskFacts("Call the bank", "", null))
        assertEquals(TaskFact.entries, taskFacts("Pay rent ~30m", "Repeats: every month 09:00", "Weekly sync"))
    }

    @Test fun fromNamesThePlaceTheTaskCameFrom() {
        val link = "source_url" to "https://docs.example.com/plan"
        assertEquals("Weekly sync", fromLabel(item("a", extra = arrayOf(link)), "Weekly sync"))
        assertNull(fromLabel(item("a"), null))
        val ask = item("a", extra = arrayOf("source" to "slack", "people" to "Ada Lovelace · DM"))
        assertTrue(fromLabel(ask, null).orEmpty().startsWith("Ada Lovelace · "))
    }
}
