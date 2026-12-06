package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import androidx.compose.foundation.layout.Row as LRow

// The Replies group of the Needs you sheet (web/src/hub/overview/ReplyQueue.tsx).
@Composable
fun ReplySection(
    rows: List<Row>,
    filtered: Boolean,
    onClear: () -> Unit,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    onOpen: (Row) -> Unit,
    onAsk: (Row) -> Unit
) {
    if (rows.isEmpty()) return
    val faq = rows.filter(::isFaq)
    val admins = adminCount(rows)
    var sending by remember { mutableStateOf(false) }
    val copyAdmins = rememberCopyText()
    val sendText = "Send all ${faq.size} FAQ answers"
    val copyText = "Copy $admins access and limit requests"
    val sendAll = {
        sending = true
        replies.sendAllFaq(faq) { sending = false }
    }
    val copy = {
        copyAdmins(adminList(rows), "$admins requests")
    }
    SectionHeader("Replies", rows.size.toString(), action = {
        when {
            filtered -> {
                Chip("Older than $STALE_DAYS days", onClear, on = true)
                Button(
                    "Dismiss all ${rows.size}",
                    { actions.dismissAll(rows) },
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm
                )
            }
            faq.size >= 2 && admins >= 2 -> MoreButton { close ->
                MenuItem(sendText, "send", {
                    close()
                    sendAll()
                }, enabled = !sending)
                MenuItem(copyText, "copy", {
                    close()
                    copy()
                })
            }
            faq.size >= 2 -> Button(sendText, {
                sendAll()
            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm, enabled = !sending)
            admins >= 2 -> Button(copyText, copy, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        }
    })
    Group {
        rows.forEachIndexed { i, r ->
            if (i > 0) Hairline()
            key(r.key) { AskRow(r, now, actions, replies, onAsk) { onOpen(r) } }
        }
    }
}

@Composable
private fun AskRow(
    row: Row,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    onAsk: (Row) -> Unit,
    onOpen: () -> Unit
) {
    val primary = askPrimary(row)
    val has = primary != "Open"
    var editing by remember(row.key) { mutableStateOf(false) }
    var text by remember(row.key) { mutableStateOf(row.draft ?: "") }
    var edited by remember(row.key) { mutableStateOf(false) }
    var busy by remember(row.key) { mutableStateOf(false) }
    var error by remember(row.key) { mutableStateOf("") }
    var showHistory by remember(row.key) { mutableStateOf(false) }
    var history by remember(row.key) { mutableStateOf<Result<ReplyHistory>?>(null) }
    LaunchedEffect(row.draft, editing) { if (!editing) text = row.draft ?: "" }
    LaunchedEffect(showHistory, history == null) {
        val who = row.people
        if (showHistory && history == null && who != null) history = runCatching { replies.history(who) }
    }
    val keep = {
        editing = false
        if (draftChanged(text, row.draft)) {
            actions.edit(row, draftPatch(text))
            edited = true
        }
    }
    val send = {
        val changed = if (editing) draftChanged(text, row.draft) else edited
        if (editing) keep()
        busy = true
        error = ""
        replies.send(row, text, changed) { ok, failure ->
            busy = false
            if (!ok) error = failure ?: "" else history = null
        }
    }
    val skip = {
        busy = true
        replies.skip(row) { busy = false }
    }
    Column {
        ListRow(
            shownTitle(row),
            askMeta(row, now),
            onClick = onOpen,
            trailing = {
                AskTrailing(row, now, has, busy, actions, onEdit = {
                    editing = true
                }, onHistory = { showHistory = !showHistory }, onAsk = { onAsk(row) }, onSkip = skip)
            },
        )
        Column(Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4)) {
            AskBody(row)
            if (drafted(row)) {
                MailCard(row) {
                    AskDraft(row, text, has && editing, { text = it }, keep)
                    if (has) AskButtons(row, now, busy, if (error.isNotEmpty()) "Retry" else primary, actions, send)
                }
            }
            if (showHistory && !row.people.isNullOrBlank()) AskHistory(askHistoryView(row, history)) { history = null }
            if (error.isNotEmpty()) Text("Not sent: $error", style = Type.meta, color = av.err)
        }
    }
}

// The Open button when there is nothing to send, then the More menu built from askMenu.
@Composable
private fun AskTrailing(
    row: Row,
    now: Long,
    has: Boolean,
    busy: Boolean,
    actions: TaskActions,
    onEdit: () -> Unit,
    onHistory: () -> Unit,
    onAsk: () -> Unit,
    onSkip: () -> Unit
) {
    val uri = LocalUriHandler.current
    val link = safeHref(row.sourceUrl)
    val open = { l: String -> uri.openUri(l) }
    if (!has && link != null) Button("Open", { open(link) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    MoreButton { close ->
        askMenu(
            row
        ).forEach { k -> AskMenuItem(k, row, now, busy, link, actions, close, onEdit, onHistory, open, onAsk, onSkip) }
    }
}

@Composable
private fun AskMenuItem(
    k: String,
    row: Row,
    now: Long,
    busy: Boolean,
    link: String?,
    actions: TaskActions,
    close: () -> Unit,
    onEdit: () -> Unit,
    onHistory: () -> Unit,
    open: (String) -> Unit,
    onAsk: () -> Unit,
    onSkip: () -> Unit
) {
    when (k) {
        "Edit draft" -> MenuItem(k, "edit", {
            close()
            onEdit()
        })
        "History" -> MenuItem(k, "history", {
            close()
            onHistory()
        })
        "Open thread" -> link?.let { l ->
            MenuItem(k, "link", {
                close()
                open(l)
            })
        }
        "Done" -> MenuItem(k, "check", {
            close()
            actions.done(row)
        }, enabled = !busy)
        "Make task" -> MenuItem(k, "add", {
            close()
            actions.toTask(row)
        }, enabled = !busy)
        "Snooze" -> snoozeOptions(now, row.profile).forEach { o ->
            MenuItem(o.label, "clock", {
                close()
                actions.snoozeAsk(row, o.at)
            }, enabled = !busy)
        }
        "Ask Claude" -> MenuItem(k, "sparkle", {
            close()
            onAsk()
        })
        "Skip" -> MenuItem(k, "close", {
            close()
            if (row.source == "gmail") actions.dismiss(row) else onSkip()
        }, enabled = !busy)
    }
}

// The quote, the status line and the ask's checklist steps.
@Composable
private fun AskBody(row: Row) {
    val status = askStatus(row)
    val parts = askParts(row.text)
    parts.quote.takeIf {
        it.isNotEmpty()
    }?.let { Text(it, style = Type.meta, color = av.metaFg, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    if (status == "Needs you") {
        Badge(status, BadgeTone.Waiting)
    } else if (showAskStatus(
            status,
            parts
        )
    ) {
        Text(status, style = Type.meta, color = if (status == "Reply ready") av.fg else av.metaFg)
    }
    parts.steps.forEach { st ->
        LRow(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            if (st.done) AvIcon("check", null, Tokens.size2xs, tint = av.metaFg)
            Text(
                st.label,
                style = Type.meta,
                color = if (st.done) av.metaFg else av.fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun AskDraft(row: Row, text: String, editing: Boolean, onText: (String) -> Unit, keep: () -> Unit) {
    if (editing) {
        TextField(text, onText, minLines = 3, placeholder = "Reply draft")
        Button(
            "Done",
            { keep() },
            Modifier.padding(top = Tokens.sp2),
            variant = ButtonVariant.Plain,
            size = ButtonSize.Sm
        )
    } else {
        Text(row.draft ?: "", style = Type.subheadline, color = av.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun AskButtons(row: Row, now: Long, busy: Boolean, label: String, actions: TaskActions, send: () -> Unit) {
    LRow(
        Modifier.fillMaxWidth().padding(top = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3, Alignment.End)
    ) {
        Button("Not now", {
            actions.snoozeAsk(row, snoozeOptions(now, row.profile).first().at)
        }, size = ButtonSize.Sm, enabled = !busy)
        Button(label, { send() }, variant = ButtonVariant.Filled, size = ButtonSize.Sm, enabled = !busy)
    }
}

@Composable
private fun AskHistory(view: AskHistoryView, onRetry: () -> Unit) {
    when (view) {
        AskHistoryView.Loading -> Text("Loading…", style = Type.meta, color = av.metaFg)
        AskHistoryView.Failed -> Button("Retry history", onRetry, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        is AskHistoryView.Empty -> Text(view.text, style = Type.meta, color = av.metaFg)
        is AskHistoryView.Lines -> view.lines.forEach {
            Text(it, style = Type.meta, color = av.metaFg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

// Duet's email approval card: To and Re lines over the draft, with its buttons under it.
internal fun mailLines(row: Row) = listOf("To" to (replyTo(row)), "Re" to shownTitle(row))

@Composable
private fun MailCard(row: Row, lines: List<Pair<String, String>> = mailLines(row), content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusSm)
    Column(
        Modifier.padding(
            top = Tokens.sp2
        ).fillMaxWidth().clip(
            shape
        ).border(
            BorderStroke(Tokens.hairline, av.border),
            shape
        ).background(av.bg).padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2),
    ) {
        lines.forEach { (k, v) ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) {
                        append("$k  ")
                    }
                    append(v)
                },
                style = Type.subheadline,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        Divider()
        content()
    }
}

// The Up next confirm under an ask row: who gets it, the exact draft (scrolls past 8 lines), then Cancel and Send.
// The draft preview shows at most this many lines before it scrolls.
private const val DRAFT_LINES = 8

@Composable
fun AskConfirm(row: Row, busy: Boolean, error: String, onCancel: () -> Unit, onSend: () -> Unit) {
    Column(Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4)) {
        MailCard(row, mailLines(row).take(1)) {
            val max = with(LocalDensity.current) { (Type.subheadline.lineHeight * DRAFT_LINES).toDp() }
            Text(
                row.draft ?: "",
                Modifier.heightIn(max = max).verticalScroll(rememberScrollState()),
                style = Type.subheadline,
                color = av.fg
            )
            if (error.isNotEmpty()) Text("Not sent: $error", style = Type.meta, color = av.err)
            LRow(
                Modifier.fillMaxWidth().padding(top = Tokens.sp2),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3, Alignment.End)
            ) {
                Button("Cancel", onCancel, variant = ButtonVariant.Plain, size = ButtonSize.Sm, enabled = !busy)
                Button(
                    if (error.isNotEmpty()) "Retry" else "Send",
                    onSend,
                    variant = ButtonVariant.Filled,
                    size = ButtonSize.Sm,
                    icon = if (error.isNotEmpty()) "refresh" else "send",
                    enabled = !busy
                )
            }
        }
    }
}
