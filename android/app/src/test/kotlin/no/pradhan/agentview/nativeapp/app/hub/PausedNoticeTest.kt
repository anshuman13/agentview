package no.pradhan.agentview.nativeapp.app.hub

import org.junit.Assert.assertEquals
import org.junit.Test

class PausedNoticeTest {
    @Test fun postsOnceAfterTwoMinutesDownAndClearsOnReconnect() {
        val p = PausedNotice()
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 0))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 119_000))
        assertEquals(PausedOp.POST, p.step(watching = true, up = false, now = 120_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 300_000))
        assertEquals(PausedOp.CANCEL, p.step(watching = true, up = true, now = 301_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = true, now = 302_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 400_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 519_000))
        assertEquals(PausedOp.POST, p.step(watching = true, up = false, now = 520_000))
    }

    @Test fun foregroundCancelsAndRestartsTheCount() {
        val p = PausedNotice()
        p.step(watching = true, up = false, now = 0)
        assertEquals(PausedOp.POST, p.step(watching = true, up = false, now = 120_000))
        assertEquals(PausedOp.CANCEL, p.step(watching = false, up = false, now = 130_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 140_000))
        assertEquals(PausedOp.NONE, p.step(watching = true, up = false, now = 259_000))
        assertEquals(PausedOp.POST, p.step(watching = true, up = false, now = 260_000))
    }

    @Test fun notWatchingNeverPosts() {
        val p = PausedNotice()
        assertEquals(PausedOp.NONE, p.step(watching = false, up = false, now = 0))
        assertEquals(PausedOp.NONE, p.step(watching = false, up = false, now = 600_000))
    }
}
