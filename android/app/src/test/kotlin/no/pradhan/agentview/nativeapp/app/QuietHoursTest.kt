package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QuietHoursTest {
    private val night = quietWindow("22:00-07:00")
    private fun of(k: NoticeKind, needsYou: Boolean = false) = Notice(k, "c", "t", "b", needsYou = needsYou)
    private fun at(h: Int, m: Int) = h * 60 + m

    @Test fun finishedIsSilentInsideTheWindow() {
        assertTrue(silentNotice(of(NoticeKind.Finished), at(23, 30), night))
        assertTrue(silentNotice(of(NoticeKind.Finished), at(3, 0), night))
        assertTrue(silentNotice(of(NoticeKind.Finished), at(6, 59), night))
        assertFalse(silentNotice(of(NoticeKind.Finished), at(7, 0), night))
        assertFalse(silentNotice(of(NoticeKind.Finished), at(12, 0), night))
    }

    @Test fun approvalAndFailedKeepTheirSound() {
        assertFalse(silentNotice(of(NoticeKind.Approval), at(23, 30), night))
        assertFalse(silentNotice(of(NoticeKind.Failed), at(23, 30), night))
    }

    @Test fun aBuildIsSilentWhenItEndsButNotWhenItNeedsYou() {
        assertTrue(silentNotice(of(NoticeKind.Builds), at(23, 30), night))
        assertFalse(silentNotice(of(NoticeKind.Builds, needsYou = true), at(23, 30), night))
    }
}
