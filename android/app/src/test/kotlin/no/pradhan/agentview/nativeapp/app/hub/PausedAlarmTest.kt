package no.pradhan.agentview.nativeapp.app.hub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PausedAlarmTest {
    @Test fun aLiveHubStepsTheRule() {
        assertEquals(AlarmOp.TICK, alarmOp(hubAlive = true))
    }

    @Test fun watchingWhileDownArmsTheTwoMinuteStep() {
        assertEquals(PAUSED_AFTER_MS, alarmAfter(watching = true, up = false))
    }

    @Test fun notWatchingCancels() {
        assertNull(alarmAfter(watching = false, up = true))
        assertNull(alarmAfter(watching = false, up = false))
    }

    @Test fun bootOrUpdateDoesNothingWithoutThePermission() {
        assertNull(rearmAfter(notifyOn = true, granted = false))
    }
}
