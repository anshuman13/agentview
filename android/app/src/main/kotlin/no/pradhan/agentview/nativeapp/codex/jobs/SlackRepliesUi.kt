package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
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
    val app = LocalContext.current.applicationContext
    val stops = remember(hub, origin) { KeptSlackStops(app, hub.prefs, origin) }
    val slack = remember(stops) { SlackReplies(hub.api, hub.writes, stops, hub::notify) }
    WhileStarted(slack) { slack.load() }
    // A stop that waited has arrived.
    LaunchedEffect(slack) {
        stops.kept.now.map { stops.waits() }.distinctUntilChanged().drop(1).collect { slack.load() }
    }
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
    ItemRow(SLACK_TITLE, tap, RowLead.None, line = s?.let { modeLine(slack, it, now) } ?: wait, menu = menu)
    if (open && s != null) SlackSheet(slack, s, items, now, onTask) { open = false }
}

private fun modeLine(slack: SlackReplies, s: SlackState, now: Long) =
    if (slack.waits.isNotEmpty()) STOP_WAITS else slackLine(s, now)

@Composable
private fun SlackMenu(slack: SlackReplies, s: SlackState, close: () -> Unit) {
    val on = shown(s.config, slack.waits).enabled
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
    val c = shown(s.config, slack.waits)
    Sheet(onDismiss, SLACK_TITLE, padded = false) {
        Group {
            ListRow(
                "Check Slack",
                modeLine(slack, s, now),
                toggle = Toggle(c.enabled, !slack.saving, slack::setEnabled)
            )
            Hairline()
            ListRow("Covers", slackCovers(s))
            if (auto) {
                Hairline()
                ListRow("Auto send", autoSendText(s), toggle = Toggle(c.autoSend, !slack.saving, slack::setAutoSend))
            }
            if (s.trying && s.texts != null) {
                Hairline()
                WhatIsSent(slack, s.texts)
            }
        }
        Notes(slack, s)
        Asks(slack, s, items, now) {
            onDismiss()
            onTask(it)
        }
    }
}

@Composable
private fun Notes(slack: SlackReplies, s: SlackState) {
    if (slack.error != null && slack.waits.isEmpty()) Footnote("Mordin does not answer. This is what it said last.")
    if (!s.config.autoSend) Footnote("Each ask becomes a task with a draft. Nothing is sent until you press Send.")
}

// The way from a try to real replies: the texts first, then Start.
@Composable
private fun WhatIsSent(slack: SlackReplies, texts: SlackTexts) {
    var open by rememberSaveable { mutableStateOf(false) }
    ListRow("Read what is sent", "And start for real", onClick = { open = true })
    if (!open) return
    Sheet({ open = false }, "What is sent", padded = false) {
        Group {
            ListRow("When Mordin does not know the answer", texts.hold)
            Hairline()
            ListRow("Before an answer Mordin knows", texts.marker)
        }
        Footnote("Each person gets the first one once in three days. Urgent messages get no reply, they wait for you.")
        ButtonRow {
            Button(
                "Start for real",
                {
                    open = false
                    slack.startForReal()
                },
                variant = ButtonVariant.Filled,
                enabled = !slack.saving,
                fill = true
            )
        }
    }
}

@Composable
private fun Asks(slack: SlackReplies, s: SlackState, items: List<Row>, now: Long, onTask: (Row) -> Unit) {
    val (tried, asks) = s.replies.partition { s.trying && it.status == "dry" }
    if (tried.isNotEmpty()) LastAsks("Would have been sent", tried, items, now, slack, onTask)
    if (asks.isNotEmpty()) LastAsks("Last asks", asks, items, now, slack, onTask)
}

@Composable
private fun LastAsks(
    title: String,
    asks: List<SlackAsk>,
    items: List<Row>,
    now: Long,
    slack: SlackReplies,
    onTask: (Row) -> Unit
) {
    var all by rememberSaveable(title) { mutableStateOf(false) }
    SectionHeader(title)
    Group {
        (if (all) asks else asks.take(ASKS_SHOWN)).forEachIndexed { i, r ->
            if (i > 0) Hairline()
            AskRow(r, items, now, slack, onTask)
        }
    }
    if (!all && asks.size > ASKS_SHOWN) {
        MoreRow("Show ${asks.size - ASKS_SHOWN} more", { all = true }, start = Tokens.listPad)
    }
}

// A tap opens the ask's task, or its Slack message once the task is gone.
@Composable
private fun AskRow(r: SlackAsk, items: List<Row>, now: Long, slack: SlackReplies, onTask: (Row) -> Unit) {
    val uri = LocalUriHandler.current
    val task = askTask(r, items)
    val link = safeHref(r.url)
    val open: (() -> Unit)? = when {
        task != null -> ({ onTask(task) })
        link != null -> ({ uri.openUri(link) })
        else -> null
    }
    val (label, tone) = askBadge(r, items)
    val again = "Mordin tries again".takeIf { r.trying }
    val leave: @Composable ColumnScope.(() -> Unit) -> Unit = { close -> LeaveOut(slack, r, close) }
    ListRow(
        listOfNotNull(r.who, r.chat).joinToString(" · "),
        listOfNotNull(slackWhen(r.at, now), again, r.text).joinToString(" · "),
        onClick = open,
        menu = leave.takeIf { r.trying },
        trailing = { Badge(label, tone) }
    )
}

@Composable
private fun LeaveOut(slack: SlackReplies, r: SlackAsk, close: () -> Unit) {
    MenuItem("Leave it out", "circle-slash", {
        close()
        slack.leaveOut(r.id)
    }, enabled = !slack.saving)
}
