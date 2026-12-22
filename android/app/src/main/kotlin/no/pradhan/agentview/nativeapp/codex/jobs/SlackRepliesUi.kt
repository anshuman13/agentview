package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Toggle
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

// The switch shows only with the hub's own value, so it never starts from a guess.
@Composable
internal fun SlackRow(hub: Hub, items: List<Row>, now: Long, onTask: (Row) -> Unit) {
    val slack = rememberSlackReplies(hub)
    var open by rememberSaveable { mutableStateOf(false) }
    val s = slack.state
    Group {
        if (s == null) {
            ListRow(SLACK_TITLE, slack.error ?: "Loading…")
        } else {
            ListRow(
                SLACK_TITLE,
                slackLine(s, now),
                onClick = { open = true },
                toggle = Toggle(s.config.enabled, !slack.saving, slack::setEnabled)
            )
        }
    }
    if (open && s != null) SlackSheet(slack, s, items, now, onTask) { open = false }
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
    if (!all && asks.size > ASKS_SHOWN) ShowAll(asks.size, { all = true })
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
