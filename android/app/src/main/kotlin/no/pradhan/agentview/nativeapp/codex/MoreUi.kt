package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.codex.meetings.summaryLines
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll

// What the meetings and wiki pages share: pinned text, open questions, Prep groups, the Series page
// and Review mode.
class CodexOps(val pins: PinActions, val review: ReviewOps, val replies: ReplyOps)

@Composable
fun ExpandRow(
    title: String,
    meta: String? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null
) {
    var open by remember(title) { mutableStateOf(false) }
    ListRow(
        title,
        meta,
        clamp = if (open) Int.MAX_VALUE else 2,
        onClick = onClick ?: { open = !open },
        trailing = trailing
    )
}

@Composable
fun QuestionList(rows: List<Question>, now: Long, onOpen: (Row) -> Unit, onResolve: (Question) -> Unit) {
    Group {
        rows.forEachIndexed { i, q ->
            if (i > 0) Hairline()
            ListRow(
                q.text,
                "${meetingTitle(q.meeting)} · ${whenText(q.at, now)}",
                onClick = { onOpen(q.meeting) },
                trailing = { Button("Resolve", { onResolve(q) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }
            )
        }
    }
}

@Composable
fun PinList(pins: List<Row>, ops: CodexOps, onOpen: ((Row) -> Unit)? = null) {
    Group {
        pins.forEachIndexed { i, r ->
            if (i > 0) Hairline()
            val link = onOpen != null && !r.meetingId.isNullOrEmpty()
            ExpandRow(
                pinText(r),
                r.people?.trim()?.ifEmpty { null }?.takeIf { link },
                onClick = if (link) { { onOpen?.invoke(r) } } else null,
                trailing = {
                    Button(
                        "Unpin",
                        { ops.pins.unpin(r) },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            )
        }
    }
}

@Composable
fun PinSheet(m: Row, ops: CodexOps, onDismiss: () -> Unit) {
    val lines = remember(m.str("summary")) { summaryLines(m.str("summary")) }
    Sheet(onDismiss, "Pin from the summary", padded = false) {
        if (lines.isEmpty()) EmptyState("No summary to pin from")
        Group {
            lines.forEachIndexed { i, l ->
                if (i > 0) Hairline()
                ListRow(
                    l,
                    onClick = {
                        ops.pins.pin(l, m)
                        onDismiss()
                    }
                )
            }
        }
    }
}

@Composable
fun GroupList(foldKey: String, group: DigestGroup, capOpen: Boolean = false, plain: Boolean = false) {
    var open by rememberSaveable(foldKey) { mutableStateOf(group.open) }
    var all by rememberSaveable(foldKey, "all") { mutableStateOf(false) }
    SectionHeader(group.label, group.rows.size.toString(), open = open, onToggle = { open = !open })
    if (!open) return
    val rows = visibleRows(group, all, capOpen)
    Group {
        rows.forEachIndexed { i, r ->
            if (i > 0) Hairline()
            if (plain) ListRow(r.title) else ListRow(r.title, r.meta, onClick = r.open)
        }
    }
    if (!all && rows.size < group.rows.size) {
        ShowAll(group.rows.size, { all = true })
    }
}
