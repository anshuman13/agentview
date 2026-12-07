package no.pradhan.agentview.nativeapp.app.hub

import org.junit.Assert.assertEquals
import org.junit.Test

class PausedAlarmTest {
    @Test fun aLiveHubStepsTheRule() {
        assertEquals(AlarmOp.TICK, alarmOp(hubAlive = true))
    }

    @Test fun aFreshProcessPostsTheNoticeItself() {
        assertEquals(AlarmOp.POST, alarmOp(hubAlive = false))
    }
}
