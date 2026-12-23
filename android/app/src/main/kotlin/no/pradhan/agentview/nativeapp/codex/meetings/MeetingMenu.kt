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
import no.pradhan.agentview.nativeapp.ui.CopyText
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// The More menu of a meeting's page: what is used less often, and what deletes.

@Composable
internal fun ColumnScope.MeetingMenu(c: MeetingCtx, v: MeetingView, onNotes: () -> Unit, close: () -> Unit) {
    var formats by remember { mutableStateOf(false) }
    if (formats) return MenuEntries(formatEntries(c, v.folds), close)
    val uri = LocalUriHandler.current
    val copyText = rememberCopyText()
    val link = safeHref(c.m.str("calendar_url"))
    val hasNotes = !c.m.str("notes").isNullOrEmpty()
    val calendar = link?.let { MenuEntry("Open calendar", "calendar") { uri.openUri(it) } }
    val copies = copyEntries(c, v, copyText)
    if (c.hub.readOnly) return MenuEntries(listOfNotNull(calendar) + copies, close)
    val delete = MenuEntry("Delete notes", "trash", danger = true) {
        c.actions.change(c.m, mapOf("notes" to ""), "Notes deleted")
        v.notes.rewritten { "" }
    }
    val entries = listOfNotNull(
        MenuEntry(if (hasNotes) "Go to your notes" else "Write notes", "edit", run = onNotes),
        MenuEntry("Ask the agent", "sparkle") { c.hub.askCodex(meetingAsk(c.m, v.all, c.now), c.m.profile) },
        calendar
    ) + copies + recordEntries(c, v) { formats = true } + roomEntries(c, v.folds) +
        listOfNotNull(delete.takeIf { hasNotes })
    MenuEntries(entries, close)
}

private fun copyEntries(c: MeetingCtx, v: MeetingView, copy: CopyText): List<MenuEntry> {
    val filled = hasContent(c.m, v.all)
    return listOfNotNull(
        v.prep?.let { MenuEntry("Copy agenda", "copy") { copy(agendaOf(c, it), "Agenda") } },
        MenuEntry("Copy follow-up", "mail") { copy(followUpText(c.m, v.all), "Follow-up") }.takeIf { filled },
        MenuEntry("Copy as Markdown", "copy") { copy(meetingMarkdown(c.m, v.all), "Meeting") }.takeIf { filled }
    )
}

private fun agendaOf(c: MeetingCtx, p: MeetingPrep): String {
    val theirs = theirActions(c.m, p.prior.map { it.meeting })
    val yours = (p.prior.flatMap { it.open } + p.tasks).map { shownTitle(it) }
    return agendaMarkdown(c.m, (theirs + yours).distinct(), p.questions.map { it.text })
}

// What is done with the summary and the transcript it is written from.
private fun recordEntries(c: MeetingCtx, v: MeetingView, onFormats: () -> Unit): List<MenuEntry> {
    val summary = !c.m.str("summary").isNullOrEmpty()
    val reads = readable(c.m, c.now) && !v.folds.reading
    val over = v.state == MState.Done || v.state == MState.Waiting
    val again = MenuEntry(readLabel(v.state) ?: "Read again", "sync") { readAgain(c, v.folds) }
    val dismiss = MenuEntry("Dismiss the transcript", "circle-slash") {
        c.actions.change(c.m, mapOf("transcript" to "done"), "Transcript dismissed")
    }
    return listOfNotNull(
        MenuEntry("Pin from the summary", "pin") { v.folds.toggle(PIN) }.takeIf { summary },
        MenuEntry("Summary format", "list-unordered", stays = true, run = onFormats).takeIf { summary && reads },
        again.takeIf { reads && over },
        dismiss.takeIf { v.state == MState.Missing }
    )
}

// Reads the transcript again with a template's instructions; the series' last pick or a guess is suggested.
private fun formatEntries(c: MeetingCtx, folds: MeetingFolds): List<MenuEntry> {
    val suggested = templateFor(c.m, seriesOf(c.st.meetings, c.m), c.hub.summaryPicks())
    return SUMMARY_TEMPLATES.map { (key, t) ->
        MenuEntry(t.label + if (key == suggested) " (suggested)" else "", "list-unordered") {
            folds.reading = true
            c.hub.rewriteSummary(c.m, key) { folds.reading = false }
        }
    }
}

private fun roomEntries(c: MeetingCtx, folds: MeetingFolds): List<MenuEntry> {
    if (!roomLeftOpen(c.m, c.now)) return emptyList()
    val was = MenuEntry("I was on the room mic", "mic") {
        folds.reading = true
        c.hub.readWithRoomMic(c.m) { folds.reading = false }
    }
    val not = MenuEntry("I was not on the room mic", "circle-slash") {
        c.actions.change(c.m, mapOf("room_me" to 0), "Saved")
    }
    return listOf(was, not)
}
