package no.pradhan.agentview.nativeapp.chat.transcript

import org.junit.Assert.assertEquals
import org.junit.Test

class EarlierStepsTest {
    @Test fun hidesAllButTheLastFiveOfALongTurn() {
        assertEquals(0, earlierSteps(0))
        assertEquals(0, earlierSteps(6))
        assertEquals(2, earlierSteps(7))
        assertEquals(35, earlierSteps(40))
    }
}
