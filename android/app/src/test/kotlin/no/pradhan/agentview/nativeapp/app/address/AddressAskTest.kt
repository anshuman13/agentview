package no.pradhan.agentview.nativeapp.app.address

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Looper
import androidx.lifecycle.ViewModelProvider
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowBuild

private const val OTHER = "192.0.2.77"
private const val LAPTOP = "http://laptop.example:7777"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AddressAskTest {
    private var fixture: ChatFixture? = null

    @After fun close() {
        fixture?.close()
        AppState.readOnly = false
    }

    private fun link() = Intent(Intent.ACTION_VIEW, Uri.parse("agentview://open?view=tasks"))
        .setClass(RuntimeEnvironment.getApplication(), MainActivity::class.java)
        .putExtra("origin", OTHER)

    // The app as the intent of another app starts it.
    private fun started(intent: Intent): Hub {
        val app: Application = RuntimeEnvironment.getApplication()
        app.getSharedPreferences("agentview", 0).edit().putString("origin", "http://studio.example:7777").commit()
        return ViewModelProvider(Robolectric.buildActivity(MainActivity::class.java, intent).create().get())[Hub::class]
    }

    @Test fun anAddressFromAnotherAppChangesNothingBeforeAYes() {
        val hub = started(link().putExtra("readonly", true).putExtra("fixture", "x"))
        assertEquals("http://studio.example:7777", hub.origin.value)
        assertEquals(AddressAsk(OTHER, "studio.example"), hub.shell.address.value)
        assertNull(hub.link.value)
        assertFalse(hub.readOnly)
        assertFalse(hub.askAddress("words are not an address"))
        hub.askAddress("192.0.2.99")
        assertEquals("the open question stays", OTHER, hub.shell.address.value?.address)
        hub.useFoundMac()
        hub.stayOnMac()
        assertEquals("http://studio.example:7777", hub.origin.value)
        assertNull(hub.shell.address.value)
    }

    @Test fun aTestOnTheEmulatorStartsWithItsOwnAddress() {
        ShadowBuild.setHardware("ranchu")
        val hub = started(link().putExtra("readonly", true))
        assertEquals("http://$OTHER", hub.origin.value)
        assertNull(hub.shell.address.value)
        assertTrue(hub.readOnly)
        assertEquals(OTHER, started(link().putExtra("ask", true)).shell.address.value?.address)
    }

    private fun answered(reply: String?): Hub {
        val answers = reply?.let { mapOf("/api/connect/who" to it) }.orEmpty()
        val hub = ChatFixture(answers, readOnly = false).also { fixture = it }.hub
        assertTrue(hub.askAddress(OTHER))
        hub.lookUpAddress()
        assertEquals(AddressStep.Looking, hub.shell.address.value?.step)
        val end = System.currentTimeMillis() + WAIT_MS
        while (hub.shell.address.value?.step == AddressStep.Looking && System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
        return hub
    }

    @Test fun onlyAMacOfYoursCanBeUsedAndTheOldOneStaysKnown() {
        for ((reply, step) in listOf(
            """{"who":"stranger"}""" to AddressStep.Stranger,
            """{"who":"nobody"}""" to AddressStep.Nobody,
            null to AddressStep.Unknown
        )) {
            val hub = answered(reply)
            val before = hub.origin.value
            assertEquals(step, hub.shell.address.value?.step)
            hub.useFoundMac()
            assertEquals(before, hub.origin.value)
            fixture?.close()
        }
        val hub = answered("""{"who":"mac","name":"Laptop","url":"$LAPTOP"}""")
        val before = hub.origin.value
        assertEquals(AddressStep.Found("Laptop", LAPTOP), hub.shell.address.value?.step)
        assertEquals(before, hub.origin.value)
        hub.useFoundMac()
        assertEquals(LAPTOP, hub.origin.value)
        assertTrue(hub.knownMacs().map { it.url }.containsAll(listOf(before, LAPTOP)))
    }
}

private const val WAIT_MS = 10_000L
