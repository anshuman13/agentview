package no.pradhan.agentview.nativeapp.codex.jobs

import no.pradhan.agentview.nativeapp.codex.codexZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

class ScheduleWordsTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun aScheduleSaysWhen() {
        val words = mapOf(
            "weekdays 08:00" to "Weekdays 08:00",
            "" to "Weekdays 08:00",
            "hourly" to "Every hour",
            "weekly mon 9:30" to "Mondays 09:30",
            "daily 07:00" to "Every day 07:00",
            "once 2026-11-01 20:38" to "Once Sun, 1 Nov 20:38",
            "30 7 * * 1-5" to "Weekdays 07:30",
            "0 9,16 * * 1" to "Mondays 09:00 and 16:00",
            "0 10 * * 0,6" to "Weekends 10:00",
            "0 10 * * 7" to "Sundays 10:00",
            "0 9 * * 1,4" to "Mondays and Thursdays 09:00",
            "15 6 * * *" to "Every day 06:15",
            "0 9 1 * *" to "Day 1 of the month 09:00",
            "*/30 8-17 * * *" to "Every half hour, 08 to 17",
            "0,30 * * * *" to "Every half hour",
            "*/15 0-8 * * 1-5" to "Every 15 minutes, 00 to 08, weekdays",
            "0 8-17 * * *" to "Every hour, 08 to 17",
            "0 */2 * * *" to "Every 2 hours",
            "* * * * *" to "Every minute"
        )
        assertEquals(words, words.mapValues { scheduleWords(it.key) })
    }

    @Test fun aCronLineWithoutShortWordsIsNeverShown() {
        val odd = listOf(
            "0 9 1 1,7 *",
            "0 9 1 * 1",
            "*/7 * * * *",
            "0,10 9 * * *",
            "*/15 8 * * *",
            "0 9 * *",
            "0 25 * * *",
            "0 9 * * mon"
        )
        for (s in odd) {
            assertNull(s, scheduleWords(s))
            assertEquals("Custom schedule", describeSchedule(s))
        }
    }
}
