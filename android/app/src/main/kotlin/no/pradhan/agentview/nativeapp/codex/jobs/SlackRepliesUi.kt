package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted

private const val SLACK_TITLE = "Reply for me in Slack"
private const val ASKS_SHOWN = 5

@Composable
private fun rememberSlackReplies(hub: Hub): SlackReplies {
    val origin by hub.origin.collectAsStateWithLifecycle()
    val slack = remember(hub, origin) { SlackReplies(hub.api, hub.writes) }
    WhileStarted(slack) { slack.load() }
    return slack
}

// Its switch is in the sheet, and shows only with the hub's own value, so it never starts from a guess. A tap tries
// again after a failed load.
@Composable
internal fun SlackRow(hub: Hub, items: List<Row>, now: Long, onTask: (Row) -> Unit) {
    val slack = rememberSlackReplies(hub)
    var open by rememberSaveable { mutableStateOf(false) }
    val s = slack.state
    val scope = rememberCoroutineScope()
    val menu: (@Composable ColumnScope.(() -> Unit) -> Unit)? = s?.let { { close -> SlackMenu(slack, it, close) } }
    val tap: () -> Unit = {
        if (s == null) {
            scope.launch { slack.load() }
        } else {
            open = true
        }
    }
    val wait = if (slack.error != null) "Could not load, tap to try again" else "Loading…"
    val line = s?.let { slackLine(it, now) } ?: wait
    ItemRow(SLACK_TITLE, tap, RowLead.None, line = line, menu = menu)
    if (open && s != null) SlackSheet(slack, s, items, now, onTask) { open = false }
}

@Composable
private fun SlackMenu(slack: SlackReplies, s: SlackState, close: () -> Unit) {
    val on = s.config.enabled
    MenuItem(if (on) "Turn off" else "Turn on", if (on) "circle-slash" else "play", {
        close()
        slack.setEnabled(!on)
    }, enabled = !slack.saving)
}

@Composable
private fun SlackSheet(
    slack: SlackReplies,
    s: SlackState,
    items: List<Row>,
    now: Long,
    onTask: (Row) -> Unit,
    onDismiss: () -> Unit
) {
    // Stays after it is turned off, so a wrong tap can be taken back while the sheet is open.
    val auto = remember { s.config.autoSend }
    Sheet(onDismiss, SLACK_TITLE, padded = false) {
        Group {
            ListRow(
                "Check Slack",
                slackLine(s, now),
                toggle = Toggle(s.config.enabled, !slack.saving, slack::setEnabled)
            )
            Hairline()
            ListRow("Covers", slackCovers(s))
            if (auto) {
                Hairline()
                ListRow(
                    "Auto send",
                    autoSendText(s),
                    toggle = Toggle(s.config.autoSend, !slack.saving, slack::setAutoSend)
                )
            }
        }
        if (!s.config.autoSend) Footnote("Each ask becomes a task with a draft. Nothing is sent until you press Send.")
        if (s.replies.isNotEmpty()) {
            LastAsks(s.replies, items, now) {
                onDismiss()
                onTask(it)
            }
        }
    }
}

@Composable
private fun LastAsks(asks: List<SlackAsk>, items: List<Row>, now: Long, onTask: (Row) -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    SectionHeader("Last asks")
    Group {
        (if (all) asks else asks.take(ASKS_SHOWN)).forEachIndexed { i, r ->
            if (i > 0) Hairline()
            AskRow(r, items, now, onTask)
        }
    }
    if (!all && asks.size > ASKS_SHOWN) {
        MoreRow("Show ${asks.size - ASKS_SHOWN} more", { all = true }, start = Tokens.listPad)
    }
}

// A tap opens the ask's task, or its Slack message once the task is gone.
@Composable
private fun AskRow(r: SlackAsk, items: List<Row>, now: Long, onTask: (Row) -> Unit) {
    val uri = LocalUriHandler.current
    val task = askTask(r, items)
    val link = safeHref(r.url)
    val open: (() -> Unit)? = when {
        task != null -> ({ onTask(task) })
        link != null -> ({ uri.openUri(link) })
        else -> null
    }
    val (label, tone) = askBadge(r, items)
    ListRow(
        listOfNotNull(r.who, r.chat).joinToString(" · "),
        listOfNotNull(slackWhen(r.at, now), r.text).joinToString(" · "),
        onClick = open,
        trailing = { Badge(label, tone) }
    )
}
