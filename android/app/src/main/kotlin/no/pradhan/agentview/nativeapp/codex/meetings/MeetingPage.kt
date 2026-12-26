package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PinSheet
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.actionsOf
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Tokens

// A meeting's page. Its name is the title. Before and during it: Join, who waits for what and your notes; after it the
// summary, your actions and the decisions (MeetingPart.kt). The rest is under the last row and in the More menu.

@Composable
private fun rememberPrep(c: MeetingCtx, ahead: Boolean): MeetingPrep? {
    val resolved by c.hub.resolvedQuestions.collectAsStateWithLifecycle()
    val st = c.st
    return remember(st.meetings, st.items, st.facts, st.chats, st.briefs, c.m.key, c.now / MINUTE_MS, resolved) {
        if (ahead && !isSolo(c.m)) prepOf(c, resolved) else null
    }
}

private fun prepOf(c: MeetingCtx, resolved: List<String>): MeetingPrep {
    val st = c.st
    val prior = priorWith(c.m, st.meetings, st.items)
    val waits = waitsOf(c.m, st.meetings, st.items, st.briefs, c.now)
    val brief = briefFor(c.m, st.items, st.facts)
    val questions = visibleQuestions(openQuestions(st.meetings, c.now), resolved)
        .filter { q -> prior.any { it.meeting.key == q.meeting.key } }
    val dm = peopleOf(c.m).singleOrNull()?.let { personInbox(it, emptyList(), st.chats, emptyList()).dm }
    val tasks = brief.tasks.flatMap { it.second }.distinctBy { it.key }
    return MeetingPrep(waits, prior, tasks, questions, prepGroups(c, prior, brief, questions, waits), dm)
}

// onFocusNotes is set when the page was opened to write notes; it is told once the page takes over.
@Composable
internal fun MeetingPage(c: MeetingCtx, onFocusNotes: (() -> Unit)?, said: String? = null, decided: Int? = null) {
    val m = c.m
    val state = meetingState(m, c.now)
    val ahead = state == MState.Upcoming || state == MState.Live
    val notes = rememberNotes(c.hub, m)
    val folds = rememberMeetingFolds(m.key, said)
    var showNotes by rememberNotesShown(m, notes)
    val v = MeetingView(
        state,
        remember(c.st.items, m.key) { actionsOf(c.st.items, m) },
        rememberPrep(c, ahead),
        remember(m, c.st.meetings, c.now) { roomToAsk(m, c.st.meetings, c.now) }.takeUnless { c.hub.readOnly },
        notes,
        folds,
        rememberTranscript(c.hub, m, state == MState.Done)
    )
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val scroll = remember(list, scope) { MeetingScroll(list, FocusRequester(), scope) }
    val toNotes = {
        showNotes = true
        scroll.toNotes()
    }
    LaunchedEffect(m.key) {
        if (onFocusNotes != null) {
            onFocusNotes()
            snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 }
            toNotes()
        }
    }
    LaunchedEffect(v.transcript.text) { showSaid(v, scroll, c.hub.readOnly) }
    var leads by rememberSaveable(m.key) { mutableStateOf(decided != null) }
    LaunchedEffect(m.key) {
        if (leads) {
            leads = false
            snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 }
            scroll.toDecisions()
        }
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader(meetingTitle(m), c.to.back) { MoreButton { close -> MeetingMenu(c, v, toNotes, close) } }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), list) {
            item(key = "head") { MeetingHead(c, v) }
            val parts = meetingParts(state, isEvent(m), filled(c, v, showNotes))
            parts.forEach { meetingPart(it, c, v, scroll, decided) }
            item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
        }
        if (!ahead && hasSeries(c)) PageFoot("The whole series") { c.to.series(seriesKeyOf(m)) }
    }
    if (folds.isOpen(PIN)) PinSheet(m, c.ops) { folds.toggle(PIN) }
}

// Opened from a transcript search hit: once the transcript is in, marks the first match and scrolls to its line.
private suspend fun showSaid(v: MeetingView, scroll: MeetingScroll, readOnly: Boolean) {
    val text = v.transcript.text?.getOrNull().orEmpty()
    if (text.isEmpty() || !v.folds.jump) return
    v.folds.jump = false
    val marked = markedTranscript(text, v.folds.query)
    if (marked.count == 0) return
    v.folds.match = 0
    snapshotFlow { scroll.list.layoutInfo.totalItemsCount }.first { it > marked.lines.size }
    scroll.fromEnd(marked.fromEnd(0) + if (readOnly) 0 else 1)
}

// Whether the series it is of was held more than once.
@Composable
private fun hasSeries(c: MeetingCtx) = remember(c.st.meetings, c.m.key, c.now / MINUTE_MS) {
    seriesMeetings(c.st.meetings, c.m.profile, seriesTitle(c.m.title), c.now).size > 1
}

private fun LazyListScope.meetingPart(
    part: MeetingPart,
    c: MeetingCtx,
    v: MeetingView,
    scroll: MeetingScroll,
    decided: Int?
) {
    val folds = v.folds
    when (part) {
        MeetingPart.Waits -> v.prep?.let { waitSections(c, it.waits, folds) }
        MeetingPart.Notes -> notesSection(c, v, scroll)
        MeetingPart.Summary -> summarySection(c.m)
        MeetingPart.Actions -> actionSection("Your actions", yourActions(v.all), c, folds)
        MeetingPart.Decisions -> decisionSection(c.m, decided)
        MeetingPart.Room -> item(key = "room") { v.room?.let { RoomQuestion(c, it) } }
        MeetingPart.NewAction -> item(key = "new-action") { NewActionField(c, folds) }
        MeetingPart.Links -> linkSection(linksOf(c.m))
        MeetingPart.More -> moreSection(c, v, scroll)
    }
}

private fun LazyListScope.moreSection(c: MeetingCtx, v: MeetingView, scroll: MeetingScroll) {
    val open = v.folds.isOpen(MORE)
    item(key = MORE) {
        val label = if (open) "Show less" else "Show links, series and more"
        MoreRow(label, { v.folds.toggle(MORE) }, start = Tokens.listPad)
    }
    if (open) meetingBelow(c, v, scroll)
}

private fun LazyListScope.notesSection(c: MeetingCtx, v: MeetingView, scroll: MeetingScroll) {
    item(key = NOTES_KEY) { GroupHeading("Your notes") }
    item(key = "notes-field") {
        val emptyAtOpen = remember(c.m.key) { c.m.str("notes").isNullOrEmpty() }
        NotesField(c.hub, c.m, v.notes, emptyAtOpen, scroll.notes)
    }
    item(key = "note-actions") { NoteActions(c, v.all) }
}

// The sections with something in them.
private fun filled(c: MeetingCtx, v: MeetingView, notes: Boolean): Set<MeetingPart> {
    val m = c.m
    val waits = v.prep?.waits
    val checks = listOf(
        MeetingPart.Waits to (waits != null && (waits.fromYou.isNotEmpty() || waits.fromThem.isNotEmpty())),
        MeetingPart.Notes to notes,
        MeetingPart.Summary to !m.str("summary").isNullOrEmpty(),
        MeetingPart.Actions to yourActions(v.all).isNotEmpty(),
        MeetingPart.Decisions to jsonList(m.str("decisions")).isNotEmpty(),
        MeetingPart.Room to (v.room != null),
        MeetingPart.Links to linksOf(m).isNotEmpty()
    )
    return checks.filter { it.second }.map { it.first }.toSet()
}

// The route of a meeting that was deleted on another device.
@Composable
internal fun GoneMeeting(onBack: () -> Unit) = Column(Modifier.fillMaxSize()) {
    PageHeader("Meeting", onBack)
    EmptyState("This meeting is gone", small = false)
}
