package no.pradhan.agentview.nativeapp.app.hub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PausedAlarmTest {
    @Test fun aLiveHubStepsTheRule() {
        assertEquals(AlarmOp.TICK, alarmOp(hubAlive = true))
    }

    @Test fun aFreshProcessPostsTheNoticeItself() {
        assertEquals(AlarmOp.POST, alarmOp(hubAlive = false))
    }

    @Test fun watchingWhileUpArmsTheLongCheck() {
        assertEquals(CHECK_AFTER_MS, alarmAfter(watching = true, up = true))
    }

    @Test fun watchingWhileDownArmsTheTwoMinuteStep() {
        assertEquals(PAUSED_AFTER_MS, alarmAfter(watching = true, up = false))
    }

    @Test fun notWatchingCancels() {
        assertNull(alarmAfter(watching = false, up = true))
        assertNull(alarmAfter(watching = false, up = false))
    }

    @Test fun bootOrUpdateArmsTheStepWhenNotificationsAreOn() {
        assertEquals(PAUSED_AFTER_MS, rearmAfter(notifyOn = true, granted = true))
    }

    @Test fun bootOrUpdateDoesNothingWhenNotificationsAreOff() {
        assertNull(rearmAfter(notifyOn = false, granted = true))
    }

    @Test fun bootOrUpdateDoesNothingWithoutThePermission() {
        assertNull(rearmAfter(notifyOn = true, granted = false))
    }
}
