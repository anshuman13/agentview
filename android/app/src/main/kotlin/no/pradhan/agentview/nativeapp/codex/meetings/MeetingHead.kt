package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.hub.readNow
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskMenu
import no.pradhan.agentview.nativeapp.codex.isLateRow
import no.pradhan.agentview.nativeapp.codex.nextNine
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.doneSwipe
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.laterSwipe
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import androidx.compose.foundation.layout.Row as LRow

// The top of a meeting's page: when it is, Join, and who waits for what.

private fun isAhead(state: MState) = state == MState.Upcoming || state == MState.Live

@Composable
internal fun MeetingHead(c: MeetingCtx, v: MeetingView) = Column(
    Modifier.fillMaxWidth().padding(bottom = Tokens.sp2),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    val uri = LocalUriHandler.current
    val m = c.m
    val link = if (isAhead(v.state)) joinLink(m) else null
    val line = if (isAhead(v.state)) aheadLine(m, c.now) else pageMeta(m)
    if (line.isNotEmpty()) {
        Text(line, Modifier.padding(horizontal = Tokens.listPad), style = Type.subheadline, color = av.fgMuted)
    }
    if (link != null) {
        ButtonRow { Button("Join", { uri.openUri(link) }, Modifier.weight(1f), ButtonVariant.Filled) }
    }
    transcriptLine(v.state)?.let { TranscriptState(it, c, v) }
}

// Why there is no summary yet. The hub tries again by itself while it waits.
@Composable
private fun TranscriptState(line: String, c: MeetingCtx, v: MeetingView) = LRow(
    Modifier.padding(horizontal = Tokens.listPad),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    Text(line, Modifier.weight(1f), style = Type.body, color = av.fg)
    if (v.state == MState.Missing && !c.hub.readOnly) {
        val label = if (v.folds.reading) "Reading" else readLabel(v.state).orEmpty()
        Button(label, { readAgain(c, v.folds) }, size = ButtonSize.Sm, enabled = !v.folds.reading)
    }
}

internal fun readAgain(c: MeetingCtx, folds: MeetingFolds) {
    folds.reading = true
    c.hub.readNow(c.m) { folds.reading = false }
}

internal fun LazyListScope.waitSections(c: MeetingCtx, w: Waits, folds: MeetingFolds) {
    waitGroup("from-you", fromYouTitle(w.fromYou), w.fromYou, folds) { r ->
        val task = r.task
        if (task == null) WaitRow(r, w.fromYou, c) else OwedRow(r, task, w.fromYou, c)
    }
    waitGroup("from-them", fromThemTitle(w.fromThem), w.fromThem, folds) { WaitRow(it, w.fromThem, c) }
}

private fun LazyListScope.waitGroup(
    key: String,
    title: String,
    rows: List<Wait>,
    folds: MeetingFolds,
    row: @Composable (Wait) -> Unit
) = itemGroup(title, rows, { "$key:${it.id}" }, folds.isOpen(key), { folds.toggle(key) }, row = row)

// What they wait for from you is a task: the ring and a swipe right finish it, a swipe left puts it off.
@Composable
private fun OwedRow(w: Wait, task: Row, rows: List<Wait>, c: MeetingCtx) {
    val open = { c.to.task(task) }
    val act = !c.hub.readOnly
    ItemRow(
        w.what,
        open,
        RowLead.Ring(RingState.Task),
        line = waitLine(w, rows),
        onRing = { c.actions.done(task) },
        start = if (act) doneSwipe { c.actions.done(task) } else null,
        end = if (act) laterSwipe { c.actions.later(task, nextNine(c.now, task.profile)) } else null,
        menu = { close -> TaskMenu(task, isLateRow(task, c.now), close, c.actions, open) }
    )
}

// What you wait for opens the task, the mail or the meeting it was promised in; a long press copies a nudge.
@Composable
private fun WaitRow(w: Wait, rows: List<Wait>, c: MeetingCtx) {
    val uri = LocalUriHandler.current
    val copyText = rememberCopyText()
    val href = safeHref(w.url)
    ItemRow(
        w.what,
        {
            when {
                w.task != null -> c.to.task(w.task)
                w.meeting != null -> c.to.meeting(w.meeting)
                href != null -> uri.openUri(href)
                w.person != null -> c.to.person(w.person)
            }
        },
        RowLead.Blank,
        line = waitLine(w, rows),
        menu = { close ->
            MenuItem("Copy nudge", "copy", {
                close()
                copyText(nudgeText(Waiting(w.who.orEmpty(), listOf(WaitingRow(w.id, w.what, 0, false)))), "Nudge")
            })
        }
    )
}
