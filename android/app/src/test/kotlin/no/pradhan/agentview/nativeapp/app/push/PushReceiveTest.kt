package no.pradhan.agentview.nativeapp.app.push

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import no.pradhan.agentview.nativeapp.app.ActionResult
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.noticeId
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private const val MAC = "http://100.64.0.1:7777"
private const val HUB = "http://100.64.0.1:7790"
private const val NOON = 12 * 60
private const val NIGHT = 23 * 60

// A decrypted push up to the notification Android shows.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushReceiveTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val manager = app.getSystemService(NotificationManager::class.java)
    private val state = PushState(on = true, hub = HUB, places = listOf(PushPlace(MAC)))

    @Before fun registered() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        app.getSharedPreferences("push", 0).edit()
            .putString("state", protocolJson.encodeToString(PushState.serializer(), state)).commit()
    }

    @After fun away() { AppState.foreground = false }

    private fun receive(json: String, minute: Int = NOON) = receivePush(app, json.toByteArray(), minute)
    private fun shown() = manager.activeNotifications.map { it.notification }
    private fun Notification.buttons() = actions.orEmpty().map { "${it.title}" }

    private fun question(id: String) = """{"v":1,"sent":1000,"origin":"$MAC","title":"Claude needs you in repo",
        "text":"Fix\nWhich?","kind":"needs","target":{"type":"chat","id":"c1"},"request":{"id":"$id","kind":"question",
        "questions":[{"question":"Which $id?","options":[{"label":"Red"},{"label":"Blue"}]}]}}"""

    private val finished = """{"v":1,"sent":1000,"origin":"$MAC","title":"Claude finished in repo","text":"Fix\nDone",
        "kind":"finished","target":{"type":"chat","id":"c1"},"sessionId":"s1"}"""

    private val reminder = """{"v":1,"sent":1000,"origin":"$HUB","title":"Pay","text":"Due 09:00","kind":"needs",
        "target":{"type":"task","id":"t1","profile":"work"},
        "actions":[{"type":"http","label":"Done","url":"$HUB/task/done?id=t1","method":"POST"}]}"""

    @Test fun twoQuestionsInARowShowWithTheirAnswers() {
        receive(question("q1"))
        receive(question("q2"))
        assertEquals(2, shown().size)
        shown().forEach { assertEquals(listOf("Red", "Blue", "Reply"), it.buttons()) }
        assertEquals(1000L, shown()[0].`when`)
    }

    @Test fun anAnsweredChatLosesItsQuestions() {
        receive(question("q1"))
        receive(finished)
        Notifier(app).answered(setOf("c1"))
        assertEquals(listOf(listOf("Reply")), shown().map { it.buttons() })
    }

    @Test fun nothingShowsForABrokenPushOrAKindThatIsOff() {
        receive("not json")
        Notifier(app).turn(NoticeKind.Finished, false)
        receive(finished)
        assertEquals(0, shown().size)
    }

    @Test fun aMutedChatStaysSilent() {
        app.getSharedPreferences("agentview", 0).edit().putStringSet("mutedAll", setOf("s1")).commit()
        receive(finished)
        assertEquals(0, shown().size)
    }

    @Test fun quietHoursSilenceOnlyWhatFinished() {
        app.getSharedPreferences("agentview", 0).edit().putString("quietHours", "22:00-07:00").commit()
        receive(finished, NIGHT)
        receive(reminder, NIGHT)
        val silent = shown().associate { "${it.extras.getCharSequence("android.title")}" to (it.priority < 0) }
        assertEquals(mapOf("Claude finished in repo" to true, "Pay" to false), silent)
    }

    @Test fun onScreenOnlyMordinShowsAndItStaysWhenTheAppOpens() {
        AppState.foreground = true
        receive(finished)
        receive(reminder)
        Notifier(app).clearChats()
        assertEquals(listOf(listOf("Done")), shown().map { it.buttons() })
    }

    @Test fun aFailedCallSaysWhyAndKeepsItsButtonAndASentOneGoes() {
        receive(reminder)
        val n = pushNotice(parsePush(reminder.toByteArray())!!, state)
        val id = noticeId(n)
        Notifier(app).settleCall(id, n.kind.channel, n.link, ActionResult.Failed("Not sent: No such task"))
        val failed = shown().single()
        assertEquals("Not sent: No such task", "${failed.extras.getCharSequence("android.text")}")
        assertEquals("Pay", "${failed.extras.getCharSequence("android.title")}")
        assertEquals(listOf("Done"), failed.buttons())
        assertNotNull(failed.contentIntent)
        Notifier(app).settleCall(id, n.kind.channel, n.link, ActionResult.Sent)
        assertEquals(0, shown().size)
    }
}
