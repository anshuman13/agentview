package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.readWithRoomMic
import no.pradhan.agentview.nativeapp.app.hub.rewriteSummary
import no.pradhan.agentview.nativeapp.app.hub.summaryPicks
import no.pradhan.agentview.nativeapp.codex.meetingAsk
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.theirActions
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// The More menu of a meeting's page: what is used less often, and what deletes.

@Composable
private fun Act(label: String, icon: String, close: () -> Unit, danger: Boolean = false, run: () -> Unit) = MenuItem(
    label,
    icon,
    {
        close()
        run()
    },
    danger
)

@Composable
internal fun ColumnScope.MeetingMenu(c: MeetingCtx, v: MeetingView, onNotes: () -> Unit, close: () -> Unit) {
    var formats by remember { mutableStateOf(false) }
    if (formats) return FormatItems(c, v.folds, close)
    val uri = LocalUriHandler.current
    val link = safeHref(c.m.str("calendar_url"))
    val hasNotes = !c.m.str("notes").isNullOrEmpty()
    val act = !c.hub.readOnly
    if (act) {
        Act(if (hasNotes) "Go to your notes" else "Write notes", "edit", close, run = onNotes)
        Act("Ask the agent", "sparkle", close) { c.hub.askCodex(meetingAsk(c.m, v.all, c.now), c.m.profile) }
    }
    if (link != null) Act("Open calendar", "calendar", close) { uri.openUri(link) }
    CopyItems(c, v, close)
    if (act) {
        RecordItems(c, v, close) { formats = true }
        RoomItems(c, v.folds, close)
    }
    if (hasNotes && act) {
        MenuSeparator()
        Act("Delete notes", "trash", close, danger = true) {
            c.actions.change(c.m, mapOf("notes" to ""), "Notes deleted")
            v.notes.rewritten { "" }
        }
    }
}

@Composable
private fun ColumnScope.CopyItems(c: MeetingCtx, v: MeetingView, close: () -> Unit) {
    val copyText = rememberCopyText()
    val prep = v.prep
    if (prep != null) Act("Copy agenda", "copy", close) { copyText(agendaOf(c, prep), "Agenda") }
    if (hasContent(c.m, v.all)) {
        Act("Copy follow-up", "mail", close) { copyText(followUpText(c.m, v.all), "Follow-up") }
        Act("Copy as Markdown", "copy", close) { copyText(meetingMarkdown(c.m, v.all), "Meeting") }
    }
}

private fun agendaOf(c: MeetingCtx, p: MeetingPrep): String {
    val theirs = theirActions(c.m, p.prior.map { it.meeting })
    val yours = (p.prior.flatMap { it.open } + p.tasks).map { shownTitle(it) }
    return agendaMarkdown(c.m, (theirs + yours).distinct(), p.questions.map { it.text })
}

// What is done with the summary and the transcript it is written from.
@Composable
private fun ColumnScope.RecordItems(c: MeetingCtx, v: MeetingView, close: () -> Unit, onFormats: () -> Unit) {
    val summary = !c.m.str("summary").isNullOrEmpty()
    val reads = readable(c.m, c.now) && !v.folds.reading
    if (summary) Act("Pin from the summary", "pin", close) { v.folds.toggle(PIN) }
    if (summary && reads) MenuItem("Summary format", "list-unordered", onFormats)
    if (reads && (v.state == MState.Done || v.state == MState.Waiting)) {
        Act(readLabel(v.state) ?: "Read again", "sync", close) { readAgain(c, v.folds) }
    }
    if (v.state == MState.Missing) {
        Act("Dismiss the transcript", "circle-slash", close) {
            c.actions.change(c.m, mapOf("transcript" to "done"), "Transcript dismissed")
        }
    }
}

// Reads the transcript again with a template's instructions; the series' last pick or a guess is suggested.
@Composable
private fun ColumnScope.FormatItems(c: MeetingCtx, folds: MeetingFolds, close: () -> Unit) {
    val suggested = templateFor(c.m, seriesOf(c.st.meetings, c.m), c.hub.summaryPicks())
    SUMMARY_TEMPLATES.forEach { (key, t) ->
        Act(t.label + if (key == suggested) " (suggested)" else "", "list-unordered", close) {
            folds.reading = true
            c.hub.rewriteSummary(c.m, key) { folds.reading = false }
        }
    }
}

@Composable
private fun ColumnScope.RoomItems(c: MeetingCtx, folds: MeetingFolds, close: () -> Unit) {
    if (!roomLeftOpen(c.m, c.now)) return
    Act("I was on the room mic", "mic", close) {
        folds.reading = true
        c.hub.readWithRoomMic(c.m) { folds.reading = false }
    }
    Act("I was not on the room mic", "circle-slash", close) {
        c.actions.change(c.m, mapOf("room_me" to 0), "Saved")
    }
}
