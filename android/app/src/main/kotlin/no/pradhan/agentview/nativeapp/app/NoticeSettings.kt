package no.pradhan.agentview.nativeapp.app

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setNotice
import no.pradhan.agentview.nativeapp.app.hub.setQuietHours
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens

private val CHAT_KINDS = listOf(NoticeKind.Finished, NoticeKind.Approval, NoticeKind.Failed)

// Settings, Notifications: a card for chats, one for builds and routines, one for quiet hours and the way to Android's
// own page. A switch shows what Android has for its channel, so the two always say the same.
@Composable
internal fun NoticeSettings(hub: Hub) {
    val on by hub.noticesOn.collectAsStateWithLifecycle()
    val granted by hub.granted.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val set = { k: NoticeKind, value: Boolean -> if (!hub.setNotice(k, value)) ctx.openChannel(k) }
    Column {
        if (!granted) {
            Group {
                SettingsRow(
                    "Turned off in Android",
                    hint = "Tap to allow notifications from AgentView",
                    onClick = { hub.wantsPermission.tryEmit(Unit) }
                )
            }
        }
        Kinds(CHAT_KINDS, on, set)
        Kinds(NoticeKind.entries - CHAT_KINDS.toSet(), on, set)
        QuietHours(hub)
        Group {
            SettingsRow("Sound and vibration", hint = "In Android's settings", onClick = {
                ctx.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                )
            })
        }
    }
}

private fun Context.openChannel(k: NoticeKind) = startActivity(
    Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, k.channel)
)

@Composable
private fun Kinds(kinds: List<NoticeKind>, on: Set<NoticeKind>, onChange: (NoticeKind, Boolean) -> Unit) {
    Group {
        kinds.forEachIndexed { i, k ->
            if (i > 0) Hairline()
            SettingsRow(k.label, hint = k.line, toggle = Toggle(k in on) { onChange(k, it) })
        }
    }
}

@Composable
private fun QuietHours(hub: Hub) {
    val window = hub.quietHours.collectAsStateWithLifecycle().value.takeIf { it in QUIET_HOURS }
    Group {
        SettingsRow(
            "Quiet hours",
            hint = "No sound at night, unless something failed or needs you",
            toggle = Toggle(window != null) { hub.setQuietHours(if (it) QUIET_HOURS.first() else "") }
        )
        if (window != null) {
            Hairline()
            val choices = QUIET_HOURS.map { it to it.replace("-", " to ") }
            ChoiceSetting("Hours", choices, window, onPick = hub::setQuietHours)
        }
    }
}

// A setting with a few choices: the row shows the current one and a tap opens them all in a menu.
@Composable
internal fun ChoiceSetting(
    label: String,
    choices: List<Pair<String, String>>,
    current: String,
    hint: String? = null,
    onPick: (String) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    ListRow(label, hint, onClick = { open = true }, trailing = {
        Box {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Chevron(choices.firstOrNull { it.first == current }?.second)
            }
            Menu(open, { open = false }) {
                choices.forEach { (value, text) ->
                    MenuItem(text, "", {
                        open = false
                        onPick(value)
                    }, checked = value == current)
                }
            }
        }
    })
}
