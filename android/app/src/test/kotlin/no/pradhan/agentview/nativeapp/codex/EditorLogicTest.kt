package no.pradhan.agentview.nativeapp.codex

import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the task editor sheet works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class EditorLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun theAskBoxMakesATaskOrAsks() {
        assertEquals(AskMode.Task, askMode("call the bank tomorrow 10", null))
        assertEquals(AskMode.Ask, askMode("what is due tomorrow", null))
        assertEquals(AskMode.Ask, askMode("call the bank tomorrow 10", AskMode.Ask))
        assertEquals(AskMode.Task, askMode("what is due tomorrow", AskMode.Task))
    }
}
