package no.pradhan.agentview.nativeapp.app.update

import no.pradhan.agentview.nativeapp.net.ApkVersion
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.parseMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateLogicTest {
    private fun served(code: Long?, building: Boolean = false) = ApkVersion(code, "0.4", "abc", building)

    @Test fun onlyANewerBuildIsReady() {
        assertEquals(UpdateState.Ready("0.4"), nextState(10, served(11), readonly = false))
        assertEquals(UpdateState.Hidden, nextState(10, served(10), readonly = false))
        assertEquals(UpdateState.Hidden, nextState(10, served(9), readonly = false))
        assertEquals(UpdateState.Hidden, nextState(10, served(null), readonly = false))
        assertEquals(UpdateState.Hidden, nextState(10, null, readonly = false))
    }

    @Test fun buildingAndReadonly() {
        assertEquals(UpdateState.Building, nextState(10, served(11, building = true), readonly = false))
        assertEquals(UpdateState.Hidden, nextState(10, served(11), readonly = true))
        assertEquals(UpdateState.Hidden, nextState(10, served(11, building = true), readonly = true))
    }

    @Test fun checksAtMostOnceAMinute() {
        assertTrue(shouldCheck(0, 5_000))
        assertFalse(shouldCheck(100_000, 159_999))
        assertTrue(shouldCheck(100_000, 160_000))
    }

    @Test fun aReadyBuildInstallsWithoutATap() {
        assertTrue(autoInstall(UpdateState.Ready("0.4")))
        for (s in listOf(UpdateState.Hidden, UpdateState.Building, UpdateState.Confirm("0.4"), UpdateState.WrongKey)) {
            assertFalse(autoInstall(s))
        }
    }

    @Test fun aCheckKeepsDownloadsAndStatesThatWaitForATap() {
        val ready = UpdateState.Ready("0.5")
        assertEquals(UpdateState.Downloading(40), afterCheck(UpdateState.Downloading(40), ready))
        assertEquals(UpdateState.WrongKey, afterCheck(UpdateState.WrongKey, ready))
        assertEquals(UpdateState.Confirm("0.4"), afterCheck(UpdateState.Confirm("0.4"), ready))
        assertEquals(UpdateState.NeedsPermission, afterCheck(UpdateState.NeedsPermission, ready))
        assertEquals(UpdateState.Hidden, afterCheck(UpdateState.Failed("x"), UpdateState.Hidden))
        assertEquals(ready, afterCheck(UpdateState.Building, ready))
    }

    @Test fun theDownloadedApkMustBeThisAppSignedAlikeAndNewer() {
        val own = "no.pradhan.agentview.nativeapp"
        assertNull(archiveVerdict(own, 10, ArchiveInfo(own, 11, sameKey = true)))
        assertEquals(UpdateState.WrongKey, archiveVerdict(own, 10, ArchiveInfo(own, 11, sameKey = false)))
        assertEquals(UpdateState.Hidden, archiveVerdict(own, 11, ArchiveInfo(own, 11, sameKey = true)))
        assertEquals(
            UpdateState.Failed("The download is another app"),
            archiveVerdict(own, 10, ArchiveInfo("other", 11, sameKey = true))
        )
        assertEquals(UpdateState.Failed("The download is not an APK"), archiveVerdict(own, 10, null))
    }

    @Test fun parsesAppUpdate() {
        assertEquals(ServerMessage.AppUpdate, parseMessage("""{"type":"app_update"}"""))
    }
}
