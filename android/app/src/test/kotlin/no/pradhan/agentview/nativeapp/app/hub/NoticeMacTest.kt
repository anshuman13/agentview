package no.pradhan.agentview.nativeapp.app.hub

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.os.Looper
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.KeptAnswer
import no.pradhan.agentview.nativeapp.app.KnownMac
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.keptOf
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.jobs.KeptSlackStops
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.Collections

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NoticeMacTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val manager = app.getSystemService(NotificationManager::class.java)

    @Before fun allow() = shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

    private fun mac(request: String, away: () -> Boolean = { false }): ChatFixture {
        val options = """[{"label":"Yes $request"},{"label":"No $request"}]"""
        val question = """{"question":"Ask $request","options":$options}"""
        val asked = """{"id":"$request","kind":"question","questions":[$question]}"""
        return ChatFixture(mapOf("/api/state" to """{"pending":[$asked]}"""), readOnly = false, files = {
            if (away()) error("away") else null
        })
    }

    private fun ChatFixture.asks() = hub.notify(Notice(NoticeKind.Approval, "c1", "Needs you in shop", "Gift cards"))

    private fun shown() = manager.activeNotifications.map { it.notification }
    private fun Notification.text(key: String) = "${extras.getCharSequence("android.$key") ?: ""}"
    private fun Notification.press(label: String) = actions.first { "${it.title}" == label }.actionIntent.send()
    private fun asking(request: String) = shown().first { it.text("text") == "Ask $request" }

    @Test fun eachMacGetsTheAnswerToItsOwnQuestion() {
        val first = mac("q1")
        val second = mac("q2")
        try {
            first.asks()
            second.asks()
            waitFor { shown().size == 2 }
            asking("q1").press("Yes q1")
            asking("q2").press("No q2")
            waitFor { shown().isEmpty() }
            assertEquals(listOf(true), first.sent.map { "\"Yes q1\"" in it })
            assertEquals(listOf(true), second.sent.map { "\"No q2\"" in it })
        } finally {
            first.close()
            second.close()
        }
    }

    private fun titled(title: String) = shown().singleOrNull { it.text("title") == title }

    @Test fun anAnswerIsKeptUntilItsMacIsBack() {
        var away = true
        val asks = mac("q1", away = { away })
        val other = mac("q2")
        try {
            away = false
            asks.hub.keepMac("Laptop")
            asks.asks()
            waitFor { shown().size == 1 }
            away = true
            asking("q1").press("Yes q1")
            waitFor { titled("Your answer has not arrived") != null }
            val kept = shown().single()
            val said = "Laptop is asleep or offline. \u201CYes q1\u201D is kept and goes out when it is back."
            assertEquals(said, kept.text("text"))
            assertEquals("Laptop", kept.text("subText"))

            Notifier(app).clearChats()
            kept.press("Retry")
            waitFor { titled("Laptop does not answer yet") != null }

            away = false
            AppState.foreground = false
            shadowOf(app.getSystemService(AlarmManager::class.java)).peekNextScheduledAlarm()!!.operation!!.send()
            waitFor { titled("Your answer has arrived") != null }
            assertEquals(1, shown().size)
            assertEquals(listOf(true), asks.sent.map { "\"Yes q1\"" in it })
            assertEquals(emptyList<String>(), other.sent)
            assertEquals(emptyList<KeptAnswer>(), keptOf(app).all())
        } finally {
            asks.close()
            other.close()
        }
    }

    @Test fun anAnswerTakenBackIsNotSentAndTheQuestionReturns() {
        var away = false
        val asks = mac("q1", away = { away })
        try {
            asks.asks()
            waitFor { shown().size == 1 }
            away = true
            asking("q1").press("Yes q1")
            waitFor { titled("Your answer has not arrived") != null }
            shown().single().press("Take it back")
            waitFor { shown().singleOrNull()?.text("text") == "Ask q1" }
            away = false
            runBlocking { keptOf(app).sendAll() }
            assertEquals(emptyList<String>(), asks.sent)
        } finally {
            asks.close()
        }
    }

    @Test fun aStopOfTheSlackRepliesArrivesWhenItsMacIsBack() {
        var away = true
        val patches = Collections.synchronizedList(mutableListOf<String>())
        val mac = ChatFixture(readOnly = false, files = { uri ->
            if (away) error("away")
            if (uri.path == "/api/assistant/autopilot") "{}".toByteArray().also { patches += uri.path } else null
        })
        try {
            val stops = KeptSlackStops(app, mac.hub.prefs, mac.hub.origin.value)
            runBlocking { stops.stop("auto_send") }
            assertEquals(setOf("auto_send"), stops.waits())
            assertEquals(emptyList<Notification>(), shown())
            away = false
            AppState.foreground = false
            shadowOf(app.getSystemService(AlarmManager::class.java)).peekNextScheduledAlarm()!!.operation!!.send()
            waitFor { titled("Replying is stopped") != null }
            assertEquals(emptySet<String>(), stops.waits())
            assertEquals(1, patches.size)
        } finally {
            mac.close()
        }
    }

    // What a visit to the page with the Macs keeps.
    private fun Hub.keepMac(name: String) {
        val macs = listOf(KnownMac(name, origin.value))
        val known = protocolJson.encodeToString(ListSerializer(KnownMac.serializer()), macs)
        prefs.edit().putString("macs", known).commit()
    }

    private fun waitFor(done: () -> Boolean) {
        val end = System.currentTimeMillis() + WAIT_MS
        while (!done() && System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
        assertTrue(shown().joinToString { it.text("title") + ": " + it.text("text") }, done())
    }
}

private const val WAIT_MS = 5_000L
