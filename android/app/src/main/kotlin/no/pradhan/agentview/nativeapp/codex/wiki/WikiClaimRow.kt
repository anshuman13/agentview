package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import androidx.compose.foundation.layout.Row as LayoutRow

@Composable
internal fun ClaimRow(
    c: Claim,
    now: Long,
    actions: TaskActions,
    review: ReviewOps,
    page: String,
    onOpenChat: (String) -> Unit,
    stale: Boolean = false,
    ungiven: Boolean = false,
    flash: Boolean = false,
    mentions: List<Row> = emptyList(),
    onTask: (Row) -> Unit = {},
    onMeeting: (Row) -> Unit = {}
) {
    val f = c.fact
    val menu = remember(f.key) { mutableStateOf(false) }
    val clip = LocalClipboardManager.current
    val uri = LocalUriHandler.current
    val contest = contestOf(f)
    var expanded by remember(f.key) { mutableStateOf(false) }
    val warn = SpanStyle(color = av.warn)
    val meta: AnnotatedString = buildAnnotatedString {
        fun part(text: String, style: SpanStyle? = null) {
            if (length > 0) append(" · ")
            if (style != null) withStyle(style) { append(text) } else append(text)
        }
        if (ungiven) part("Not given to chats")
        if (f.str("state") == "proposed") part("Proposed")
        contest?.let { part("Contested by ${it.by} - ${agoText(it.at, now)}", warn) }
        sourcesOf(f).firstOrNull()?.let { part(it.label) }
    }
    var contesting by remember(f.key) { mutableStateOf(false) }
    var note by remember(f.key) { mutableStateOf("") }
    var editing by remember(f.key) { mutableStateOf(false) }
    val retired = f.str("state") == "retired"
    val acts = claimActions(f, stale)
    val links = sourcesOf(f).drop(1).mapNotNull { s -> safeHref(s.url)?.let { s to it } }
    val menuContent: @Composable ColumnScope.(() -> Unit) -> Unit = { dismiss ->
        val pick = { act: () -> Unit ->
            {
                dismiss()
                act()
            }
        }
        if ("edit" in acts.menu) MenuItem("Edit", "edit", pick { editing = true })
        if ("cite" in acts.menu) {
            MenuItem(
                "Cite",
                "link",
                pick {
                    clip.setText(AnnotatedString(citeText(page, f, now)))
                    actions.say("Claim copied")
                }
            )
        }
        if ("contest" in acts.menu) MenuItem("Contest", "report", pick { contesting = true })
        if ("resolve" in acts.menu) {
            MenuItem(
                "Resolve",
                "check",
                pick { actions.change(f, mapOf("contested" to null), "Marked as resolved") }
            )
        }
        if (links.isNotEmpty()) MenuSeparator()
        links.forEach { (s, href) -> MenuItem("${s.kindLabel}: ${s.label}", s.icon, pick { uri.openUri(href) }) }
        c.old.forEach { o ->
            MenuItem(
                "Replaced ${o.long("at")?.let { shortDate(it, now) } ?: ""}".trim(),
                "history",
                {},
                enabled = false
            )
        }
        if (mentions.isNotEmpty()) MenuSeparator()
        mentions.forEach { r ->
            if (r.table == "meetings") {
                MenuItem(
                    meetingTitle(r) + (r.long("starts_at")?.let { " ${dayLabel(it)}" } ?: ""),
                    "calendar",
                    pick { onMeeting(r) }
                )
            } else {
                MenuItem(shownTitle(r), "checklist", pick { onTask(r) })
            }
        }
        chatOf(f)?.let { id ->
            MenuSeparator()
            MenuItem("Open chat", "sparkle", pick { onOpenChat(id) })
        }
        f.long(
            "at"
        )?.let {
            MenuSeparator()
            MenuItem(
                "${if (stale) "Still true? " else ""}Updated ${shortDate(it, now)}",
                "history",
                {},
                enabled = false
            )
        }
        if ("retire" in acts.menu || "restore" in acts.menu) {
            MenuItem(
                if (retired) "Restore" else "Retire",
                if (retired) "history" else "archive",
                pick {
                    if (retired) {
                        actions.change(
                            f,
                            mapOf("state" to null),
                            "Claim restored"
                        )
                    } else {
                        actions.retireClaim(f)
                    }
                },
                danger = !retired
            )
        }
    }
    Column {
        ListRow(
            f.str("text") ?: "",
            meta,
            lines = if (expanded) Int.MAX_VALUE else 3,
            metaLines = 1,
            selected = flash,
            onClick = { expanded = !expanded },
            onLongClick = if (acts.menu.isEmpty()) null else ({ menu.value = true }),
            trailing = {
                acts.buttons.forEach { b ->
                    when (b) {
                        "reject" -> IconBtn("close", "Reject", { review.reject(listOf(f)) })
                        "approve" -> IconBtn("check", "Approve", { review.approve(listOf(f)) })
                        "confirm" -> Button(
                            "Confirm",
                            { actions.confirmClaim(f) },
                            variant = ButtonVariant.Tinted,
                            size = ButtonSize.Sm
                        )
                        else -> MoreButton(expanded = menu, content = menuContent)
                    }
                }
            }
        )
        contest?.note?.ifEmpty { null }?.let {
            Text(
                it,
                Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
        if (editing) {
            ClaimTextSheet(
                "Edit claim",
                f.str("text") ?: "",
                "Save",
                { editing = false }
            ) { text -> review.edit(f, text) }
        }
        if (contesting) {
            ContestSheet(note, { note = it }, { contesting = false }, {
                contesting = false
                note = ""
            }) {
                contesting = false
                actions.change(f, mapOf("contested" to contestJson(note, now)), "Claim contested")
                note = ""
            }
        }
    }
}

// Asks why the claim is wrong; the note outlives a swipe-away and Cancel clears it.
@Composable
private fun ContestSheet(
    note: String,
    onNote: (String) -> Unit,
    onDismiss: () -> Unit,
    onCancel: () -> Unit,
    onContest: () -> Unit
) {
    Sheet(onDismiss, "Contest claim", full = false) {
        FieldLabel("Why is this claim wrong?")
        TextField(
            note,
            onNote,
            Modifier.padding(vertical = Tokens.sp4),
            placeholder = "What is wrong or out of date? Link a source if you have one.",
            minLines = 2
        )
        LayoutRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)) {
            Button("Cancel", onCancel, variant = ButtonVariant.Plain)
            Button("Contest", onContest, variant = ButtonVariant.Filled)
        }
    }
}

// The page's proposed claims with Reject all and Approve all, then what was decided until the page is left (web PendingBanner).
@Composable
internal fun PendingBanner(
    page: Row,
    proposed: List<Row>,
    decided: String?,
    readOnly: Boolean,
    onReject: () -> Unit,
    onApprove: () -> Unit
) {
    if (proposed.isEmpty()) {
        if (decided != null) {
            LayoutRow(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                AvIcon("check", null, tint = av.fgMuted)
                Text(decided, style = Type.subheadline, color = av.fgMuted)
            }
        }
        return
    }
    LayoutRow(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text(
            (if (page.str("state") == "proposed") "New page with " else "") + plural(proposed.size, "proposed claim"),
            Modifier.weight(1f),
            style = Type.subheadline,
            color = av.fg
        )
        if (!readOnly) {
            Button("Reject all", onReject, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            Button("Approve all", onApprove, variant = ButtonVariant.Tinted, size = ButtonSize.Sm)
        }
    }
}
