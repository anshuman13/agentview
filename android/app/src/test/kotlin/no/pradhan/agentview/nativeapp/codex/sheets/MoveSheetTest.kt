package no.pradhan.agentview.nativeapp.codex.sheets

import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.ms
import no.pradhan.agentview.nativeapp.codex.tasks.Shift
import no.pradhan.agentview.nativeapp.codex.tasks.shiftsAt
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// Where a task can move to. NOW is Saturday 7 November 2026, 10:30 UTC.
class MoveSheetTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun eachDayIsTheOneItNames() = assertEquals(
        listOf(ms(2026, 11, 7, 19), ms(2026, 11, 8, 9), ms(2026, 11, 9, 9), ms(2026, 12, 7, 9), null),
        Shift.entries.map { it.at(NOW) }
    )

    @Test fun onAMondayNextWeekIsTheNextMonday() =
        assertEquals(ms(2026, 11, 16, 9), Shift.NextWeek.at(ms(2026, 11, 9, 8)))

    @Test fun tonightIsLeftOutFromSeven() {
        val seven = NOW + 8 * HOUR_MS + HOUR_MS / 2
        assertEquals(listOf(Shift.Tonight, Shift.Tomorrow, Shift.NextWeek, Shift.NoDate), shiftsAt(seven - 1))
        assertEquals(listOf(Shift.Tomorrow, Shift.NextWeek, Shift.NoDate), shiftsAt(seven))
    }
}
