package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StatusDotTest {
    @Test fun runningPulsesOnlyWithAnimations() {
        assertTrue(pulses(DotState.Running, 1f))
        assertTrue(pulses(DotState.Busy, 0.5f))
        assertFalse(pulses(DotState.Running, 0f))
    }

    @Test fun okNeverPulses() {
        assertFalse(pulses(DotState.Ok, 1f))
    }
}
