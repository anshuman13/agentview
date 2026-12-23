package no.pradhan.agentview.nativeapp.app.push

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.ChoiceSetting
import no.pradhan.agentview.nativeapp.app.HintedRow
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import org.unifiedpush.android.connector.UnifiedPush

private const val LABEL = "When Mekk is closed"
private const val NTFY_PAGE = "https://f-droid.org/packages/io.heckel.ntfy/"
private const val ON = "on"

// Settings, This phone: pushes that arrive with the app closed. The ntfy server is checked only while this row shows.
@Composable
internal fun PushSetting(hub: Hub, macName: String) {
    val push = hub.push
    val state by push.state.collectAsStateWithLifecycle()
    val reaches by push.phoneReaches.collectAsStateWithLifecycle()
    val origin by hub.origin.collectAsStateWithLifecycle()
    var installed by remember { mutableStateOf(push.installed()) }
    val activity = LocalActivity.current
    WhileStarted(state.keys, origin) {
        installed = push.installed()
        push.check()
    }
    val row = pushRow(state, installed, origin, macName, reaches)
    if (row.tap == PushTap.Menu) {
        ChoiceSetting(LABEL, listOf(ON to "On", "" to "Off"), ON, row.line) {
            if (it != ON && hub.writes.allowed()) push.turnOff()
        }
        return
    }
    val tap = { hub.tapPush(row.tap, activity) }
    HintedRow(LABEL, row.value, row.line, tap.takeIf { row.tap != PushTap.Nothing })
}

private fun Hub.tapPush(tap: PushTap, activity: Activity?) {
    if (activity == null || (tap != PushTap.Install && !writes.allowed())) return
    when (tap) {
        PushTap.Install -> activity.openNtfyPage()
        PushTap.TurnOn -> UnifiedPush.tryUseDefaultDistributor(activity) { picked -> if (picked) push.turnOn() }
        PushTap.Renew -> push.renew()
        PushTap.Send -> push.sendSoon()
        else -> Unit
    }
}

private fun Context.openNtfyPage() {
    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(NTFY_PAGE))) }
}
