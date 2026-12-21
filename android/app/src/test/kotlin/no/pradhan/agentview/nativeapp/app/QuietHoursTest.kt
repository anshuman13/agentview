package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QuietHoursTest {
    private val night = quietWindow("22:00-07:00")
    private fun at(h: Int, m: Int) = h * 60 + m

    @Test fun finishedIsSilentInsideTheWindow() {
        assertTrue(silentNotice(NoticeKind.Finished, at(23, 30), night))
        assertTrue(silentNotice(NoticeKind.Finished, at(3, 0), night))
        assertTrue(silentNotice(NoticeKind.Finished, at(6, 59), night))
        assertFalse(silentNotice(NoticeKind.Finished, at(7, 0), night))
        assertFalse(silentNotice(NoticeKind.Finished, at(12, 0), night))
    }

    @Test fun approvalAndFailedKeepTheirSound() {
        assertFalse(silentNotice(NoticeKind.Approval, at(23, 30), night))
        assertFalse(silentNotice(NoticeKind.Failed, at(23, 30), night))
    }
}
