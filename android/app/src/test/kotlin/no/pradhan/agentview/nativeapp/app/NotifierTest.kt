package no.pradhan.agentview.nativeapp.app

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import no.pradhan.agentview.nativeapp.app.hub.RunningNote
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

// The switches in Settings against Android's channels.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotifierTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val manager = app.getSystemService(NotificationManager::class.java)
    private val all = NoticeKind.entries.toSet()

    @Before fun allow() = shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

    @Test fun everySwitchHasItsOwnChannel() {
        assertEquals(all, Notifier(app).kindsOn())
        val ids = NoticeKind.entries.associate { it.name to it.channel }
        assertEquals(
            mapOf(
                "Finished" to "finished",
                "Approval" to "approvals",
                "Failed" to "failed",
                "Builds" to "builds",
                "Routines" to "routines"
            ),
            ids
        )
        ids.values.forEach { assertTrue(it, manager.getNotificationChannel(it) != null) }
    }

    @Test fun offTakesTheChannelAwayAndSurvivesARestart() {
        assertTrue(Notifier(app).turn(NoticeKind.Builds, false))
        assertNull(manager.getNotificationChannel("builds"))
        assertEquals(all - NoticeKind.Builds, Notifier(app).kindsOn())
        assertTrue(Notifier(app).turn(NoticeKind.Builds, true))
        assertEquals(all, Notifier(app).kindsOn())
    }

    @Test fun aChannelBlockedInAndroidShowsOffAndStaysSo() {
        manager.createNotificationChannel(
            NotificationChannel("failed", "Failed chats", NotificationManager.IMPORTANCE_NONE)
        )
        val notifier = Notifier(app)
        assertEquals(all - NoticeKind.Failed, notifier.kindsOn())
        assertFalse(notifier.turn(NoticeKind.Failed, true))
        assertEquals(all - NoticeKind.Failed, notifier.kindsOn())
    }

    @Test fun theOldOffSwitchTurnsEveryKindOff() {
        val prefs = app.getSharedPreferences("agentview", Context.MODE_PRIVATE)
        prefs.edit().putBoolean("notify", false).commit()
        val notifier = Notifier(app)
        assertEquals(emptySet<NoticeKind>(), notifier.kindsOn())
        notifier.turn(NoticeKind.Finished, true)
        assertEquals(setOf(NoticeKind.Finished), Notifier(app).kindsOn())
    }

    private fun buttons() = manager.activeNotifications.single().notification.actions.orEmpty().map { "${it.title}" }

    @Test fun allowShowsOnlyWhenTheWholeRequestDoes() {
        val n = Notice(NoticeKind.Approval, "c1", "Run a command", "ls", NoticeAsk.Permission, "p1")
        Notifier(app).post(n)
        assertEquals(listOf("Deny"), buttons())
        Notifier(app).post(n.copy(allow = true))
        assertEquals(listOf("Allow", "Deny"), buttons())
    }

    @Test fun aRunningChatHasStopAndNothingWhileItWaits() {
        val note = RunningNote("c1", "Fix tests", "Working", 5L, 0)
        Notifier(app).running(listOf(note))
        assertEquals(listOf("Stop"), buttons())
        Notifier(app).running(listOf(note.copy(pending = 1)))
        assertEquals(emptyList<String>(), buttons())
    }
}
