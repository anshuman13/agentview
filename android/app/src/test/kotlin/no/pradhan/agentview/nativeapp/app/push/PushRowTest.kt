package no.pradhan.agentview.nativeapp.app.push

import org.junit.Assert.assertEquals
import org.junit.Test
import org.unifiedpush.android.connector.FailedReason

private const val MAC = "http://100.64.0.1:7777"
private val KEYS = PushKeys("https://ntfy.example.com/upAbc", "key", "auth")
private val OLD = KEYS.copy(endpoint = "https://ntfy.example.com/upOld")

class PushRowTest {
    private fun on(
        mac: PushPlace = PushPlace(MAC, KEYS),
        mordin: PushPlace = PushPlace(MORDIN, KEYS)
    ) = PushState(on = true, keys = KEYS, places = listOf(mac, mordin))

    private fun row(state: PushState, installed: Boolean = true, reaches: Boolean = true) =
        pushRow(state, installed, MAC, "Studio", reaches)

    @Test fun beforeThereIsAnEndpoint() {
        assertEquals(
            PushRow("Not set up", "Install ntfy from F-Droid and set your server in it", PushTap.Install),
            row(on(), installed = false)
        )
        assertEquals(
            PushRow("Off", "Set your own server as default in ntfy, then tap here", PushTap.TurnOn),
            row(PushState())
        )
        assertEquals(PushRow("Setting up", null, PushTap.Nothing), row(PushState(on = true)))
        assertEquals(
            PushRow("Not set up", "Open ntfy and allow UnifiedPush", PushTap.TurnOn),
            row(PushState(failure = failureText(FailedReason.ACTION_REQUIRED)))
        )
    }

    @Test fun refusedByAMac() {
        assertEquals(
            PushRow("Not set up", "Set ntfy to your own server first", PushTap.Renew),
            row(on(PushPlace(MAC, OLD, NO_SERVER), PushPlace(MORDIN, refused = OTHER_SERVER)))
        )
        assertEquals(
            PushRow("Not set up", "No ntfy server is set on this Mac", PushTap.Send),
            row(on(mac = PushPlace(MAC, refused = NO_SERVER)))
        )
        assertEquals(
            PushRow("Not set up", "No ntfy server is set on Mordin's Mac", PushTap.Send),
            row(on(mordin = PushPlace(MORDIN, KEYS, NO_SERVER)))
        )
        assertEquals(
            PushRow("Not set up", "Studio did not accept the address from ntfy", PushTap.Renew),
            row(on(mac = PushPlace(MAC, refused = BAD_ADDRESS)))
        )
    }

    @Test fun onWithTheFirstLineThatApplies() {
        val unsent = PushPlace(MORDIN, OLD)
        val blind = PushPlace(MAC, KEYS, reachable = false)
        assertEquals(PushRow("On", null, PushTap.Menu), row(on()))
        assertEquals(
            "Can't reach your ntfy server. Is NetBird connected?",
            row(on(blind, unsent), reaches = false).line
        )
        assertEquals("Studio can't reach your ntfy server", row(on(blind, unsent)).line)
        assertEquals(
            "Mordin can't reach your ntfy server",
            row(on(mordin = PushPlace(MORDIN, KEYS, reachable = false))).line
        )
        assertEquals("Not sent to Mordin yet", row(on(mordin = unsent)).line)
        assertEquals("Not sent to Studio yet", row(on(mac = PushPlace(MAC))).line)
    }

    @Test fun theKeysDoNotPrintThemselves() {
        assertEquals(false, "example" in on().toString() || "auth" in on().toString())
    }
}
