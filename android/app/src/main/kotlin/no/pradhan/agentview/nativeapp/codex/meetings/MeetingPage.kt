package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.readNow
import no.pradhan.agentview.nativeapp.app.hub.rewriteSummary
import no.pradhan.agentview.nativeapp.app.hub.summaryPicks
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DigestGroup
import no.pradhan.agentview.nativeapp.codex.DigestLine
import no.pradhan.agentview.nativeapp.codex.ExpandRow
import no.pradhan.agentview.nativeapp.codex.GroupList
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PinList
import no.pradhan.agentview.nativeapp.codex.PinSheet
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.meetingAsk
import no.pradhan.agentview.nativeapp.codex.meetingAskText
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.actionsOf
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.pinsOf
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.stripWhen
import no.pradhan.agentview.nativeapp.codex.theirActions
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.ui.ApprovalCard
import no.pradhan.agentview.nativeapp.ui.ApprovalFact
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SerifTitle
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import androidx.compose.foundation.layout.Row as LRow

private const val PRIOR_DECISIONS = 3

private fun LazyListScope.actionGroup(rows: List<Row>, c: MeetingCtx) {
    item {
        Group {
            rows.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                ActionLine(
                    r,
                    c.m,
                    c.now,
                    c.actions,
                    c.hub.readOnly,
                    onTask = c.onTask
                )
            }
        }
    }
}

private class PrepData(
    val prior: List<Prior>,
    val brief: Brief,
    val theirs: List<String>,
    val questions: List<Question>,
    val person: String?,
    val between: List<Between>,
    val groups: List<DigestGroup>
)

private class MeetingCtx(val hub: Hub, val st: CodexState, val m: Row, val now: Long, val actions: TaskActions, val ops: CodexOps, val onMeeting: (Row) -> Unit, val onPerson: (String) -> Unit, val onSeries: (String) -> Unit, val onTask: (Row) -> Unit)

private class MeetingFolds(val pinning: MutableState<Boolean>, val more: MutableState<Boolean>, val unassigned: MutableState<Boolean>, val notMine: MutableState<Boolean>, val transcriptOpen: MutableState<Boolean>, val newAction: MutableState<String>, val context: MutableState<Boolean>, val transcriptQuery: MutableState<String>, val transcriptCur: MutableState<Int>, val jump: MutableState<Boolean>)

@Composable
private fun rememberMeetingFolds(key: String, said: String?) = MeetingFolds(
    rememberSaveable(key) { mutableStateOf(false) },
    rememberSaveable(key) { mutableStateOf(said != null) },
    rememberSaveable(key) { mutableStateOf(false) },
    rememberSaveable(key) { mutableStateOf(false) },
    rememberSaveable(key) { mutableStateOf(said != null) },
    rememberSaveable(key) { mutableStateOf("") },
    rememberSaveable(key) { mutableStateOf(false) },
    rememberSaveable(key) { mutableStateOf(said.orEmpty()) },
    rememberSaveable(key) { mutableStateOf(-1) },
    rememberSaveable(key) { mutableStateOf(said != null) },
)

@Composable
private fun rememberPrep(c: MeetingCtx, state: MState): PrepData? {
    val st = c.st
    val m = c.m
    val resolved by c.hub.resolvedQuestions.collectAsStateWithLifecycle()
    return remember(st.meetings, st.items, st.facts, st.chats, st.briefs, m.key, c.now / MINUTE_MS, resolved) {
        if ((state == MState.Upcoming || state == MState.Live) && !isSolo(m)) {
            val prior = priorWith(m, st.meetings, st.items)
            val person = peopleOf(m).singleOrNull()
            val between = person?.let {
                betweenRows(personInbox(it, st.items, st.chats, unanswered(st.briefs)), firstName(displayName(it)))
            } ?: emptyList()
            val brief = briefFor(m, st.items, st.facts)
            val theirs = theirActions(m, prior.map { it.meeting })
            val questions = visibleQuestions(openQuestions(st.meetings, c.now), resolved)
                .filter { q -> prior.any { it.meeting.id == q.meeting.id && it.meeting.profile == q.profile } }
            PrepData(prior, brief, theirs, questions, person, between, prepGroups(c, prior, brief, theirs, questions))
        } else {
            null
        }
    }
}

@Composable
private fun rememberTranscript(hub: Hub, m: Row, done: Boolean): Pair<Result<String?>?, () -> Unit> {
    var transcript by remember(m.key) { mutableStateOf<Result<String?>?>(null) }
    var tries by remember(m.key) { mutableStateOf(0) }
    LaunchedEffect(m.key, done, m.str("summary"), tries) {
        if (done) transcript = hub.meetings.transcript(m.profile, m.id)
    }
    return transcript to {
        transcript = null
        tries++
    }
}

// Notes that were there once stay on the page while they are cleared.
@Composable
private fun rememberNotesShown(m: Row, notes: HeldField): MutableState<Boolean> {
    val written = !m.str("notes").isNullOrEmpty() || notes.typed.isNotEmpty()
    val shown = rememberSaveable(m.key) { mutableStateOf(written) }
    LaunchedEffect(written) { if (written) shown.value = true }
    return shown
}

@Composable
fun MeetingPage(
    hub: Hub,
    st: CodexState,
    m: Row,
    now: Long,
    actions: TaskActions,
    ops: CodexOps,
    onMeeting: (Row) -> Unit,
    onPerson: (String) -> Unit,
    onSeries: (String) -> Unit,
    onTask: (Row) -> Unit,
    onFocusNotes: (() -> Unit)?,
    said: String? = null
) {
    val notes = rememberNotes(hub, m)
    val c = MeetingCtx(hub, st, m, now, actions, ops, onMeeting, onPerson, onSeries, onTask)
    val state = meetingState(m, now)
    val all = remember(st.items, m.key) { actionsOf(st.items, m) }
    val prep = rememberPrep(c, state)
    val notesEmptyAtOpen = remember(m.key) { m.str("notes").isNullOrEmpty() }
    val folds = rememberMeetingFolds(m.key, said)
    var showNotes by rememberNotesShown(m, notes)
    val (transcript, reloadTranscript) = rememberTranscript(hub, m, state == MState.Done)
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val scrollFromEnd = { k: Int ->
        scope.launch {
            list.animateScrollToItem(
                list.layoutInfo.totalItemsCount - 1 - k
            )
        }
        Unit
    }
    val notesFocus = remember { FocusRequester() }
    val toNotes = {
        showNotes = true
        scope.launch {
            withFrameNanos { }
            if (list.scrollToKey(NOTES_KEY)) notesFocus.requestFocus()
        }
        Unit
    }
    LaunchedEffect(m.key) {
        if (onFocusNotes != null) {
            onFocusNotes()
            snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 }
            toNotes()
        }
    }
    // Opened from a transcript search hit: once the transcript is in, mark the first match and scroll to its line.
    LaunchedEffect(transcript) {
        val text = transcript?.getOrNull()?.takeIf { it.isNotEmpty() } ?: return@LaunchedEffect
        if (!folds.jump.value) return@LaunchedEffect
        folds.jump.value = false
        val (segments, starts) = markedTranscript(text, queryWords(folds.transcriptQuery.value))
        if (starts.last() == 0) return@LaunchedEffect
        folds.transcriptCur.value = 0
        snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > segments.size }
        scrollFromEnd(segments.size - starts.indexOfLast { it <= 0 } + if (hub.readOnly) 0 else 1)
    }
    LazyColumn(Modifier.fillMaxWidth(), list) {
        meetingHeader(c, state, all, notes, toNotes)
        for (part in meetingParts(state, isEvent(m), filled(c, all, prep, showNotes))) when (part) {
            MeetingPart.Notes -> {
                item(key = NOTES_KEY) { NotesHeader(c, all) }
                item(key = "notes-field") { NotesField(hub, m, notes, notesEmptyAtOpen, notesFocus) }
            }
            MeetingPart.More -> {
                item {
                    SectionHeader("More", open = folds.more.value, onToggle = { folds.more.value = !folds.more.value })
                }
                if (folds.more.value) meetingMore(c, state, all, folds, transcript, reloadTranscript, scrollFromEnd)
            }
            else -> meetingSection(part, c, all, prep, folds)
        }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    if (folds.pinning.value) PinSheet(m, ops) { folds.pinning.value = false }
}

private fun LazyListScope.meetingSection(
    part: MeetingPart,
    c: MeetingCtx,
    all: List<Row>,
    prep: PrepData?,
    folds: MeetingFolds
) = when (part) {
    MeetingPart.Prep -> prep?.let { meetingPrep(c, it) } ?: Unit
    MeetingPart.Summary -> meetingSummary(c, folds)
    MeetingPart.Pins -> meetingPins(c)
    MeetingPart.Actions -> myActions(c, all)
    MeetingPart.Review -> reviewActions(c, all.filter { it.status == "suggested" })
    MeetingPart.Decisions -> meetingDecisions(c)
    MeetingPart.NewAction -> item { NewActionField(c, folds.newAction) }
    MeetingPart.Links -> meetingLinks(linksOf(c.m))
    MeetingPart.Notes, MeetingPart.More -> Unit
}

// The sections with something in them.
private fun filled(c: MeetingCtx, all: List<Row>, prep: PrepData?, notes: Boolean): Set<MeetingPart> {
    val m = c.m
    val checks = listOf(
        MeetingPart.Prep to (prep != null && (prep.groups.isNotEmpty() || prep.between.isNotEmpty())),
        MeetingPart.Notes to notes,
        MeetingPart.Summary to !m.str("summary").isNullOrEmpty(),
        MeetingPart.Pins to pinsOf(c.st.items, listOf(m)).isNotEmpty(),
        MeetingPart.Actions to all.any { it.status == "open" || it.status == "done" },
        MeetingPart.Review to all.any { it.status == "suggested" },
        MeetingPart.Decisions to jsonList(m.str("decisions")).isNotEmpty(),
        MeetingPart.Links to linksOf(m).isNotEmpty()
    )
    return checks.filter { it.second }.map { it.first }.toSet()
}

private const val NOTES_KEY = "my-notes"

private suspend fun LazyListState.scrollToKey(key: Any): Boolean {
    while (true) {
        layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }?.let {
            animateScrollToItem(it.index)
            return true
        }
        val last = layoutInfo.visibleItemsInfo.lastOrNull() ?: return false
        if (last.index >= layoutInfo.totalItemsCount - 1) return false
        scrollToItem(maxOf(last.index, firstVisibleItemIndex + 1))
    }
}

private fun LazyListScope.meetingHeader(
    c: MeetingCtx,
    state: MState,
    all: List<Row>,
    notes: HeldField,
    onNotes: () -> Unit
) {
    item {
        MeetingTitle(c, state, all, notes, onNotes)
        if (!c.m.str("room").isNullOrEmpty() && c.m.long("room_me") == null) RoomMic(c.hub, c.m)
    }
}

private fun LazyListScope.meetingLinks(links: List<MeetingLink>) {
    item { SectionHeader("Links", links.size.toString()) }
    item {
        val uri = LocalUriHandler.current
        Group {
            links.forEachIndexed { i, l ->
                if (i > 0) Hairline()
                ListRow(
                    l.title,
                    l.domain,
                    onClick = { uri.openUri(l.url) },
                    trailing = { AvIcon("link-external", tint = av.fgMuted) }
                )
            }
        }
    }
}

@Composable
private fun MeetingTitle(c: MeetingCtx, state: MState, all: List<Row>, notes: HeldField, onNotes: () -> Unit) {
    val m = c.m
    val link = safeHref(m.str("calendar_url"))
    val copyable = hasContent(m, all)
    val uri = LocalUriHandler.current
    val copyText = rememberCopyText()
    var reading by remember(m.key) { mutableStateOf(false) }
    val read = {
        reading = true
        c.hub.readNow(m) { reading = false }
    }
    val ahead = state == MState.Upcoming || state == MState.Live
    val canRead = state == MState.Done && readable(m, c.now) && !c.hub.readOnly
    val hasNotes = !m.str("notes").isNullOrEmpty()
    val readText = readLabel(state)
    Column(
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp8, bottom = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (isEvent(m)) Text("Event", style = Type.footnote, color = av.fgMuted)
        LRow(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            Text(meetingTitle(m), Modifier.weight(1f), style = SerifTitle)
            if (link != null || copyable || canRead || hasNotes || !c.hub.readOnly) {
                MoreButton { close ->
                    if (!c.hub.readOnly) {
                        MenuItem(if (hasNotes) "Go to my notes" else "Write notes", "edit", {
                            close()
                            onNotes()
                        })
                    }
                    if (link != null) {
                        MenuItem("Open calendar", "calendar", {
                            close()
                            uri.openUri(link)
                        })
                    }
                    if (copyable) {
                        MenuItem(
                            "Copy follow-up",
                            "mail",
                            {
                                close()
                                copyText(followUpText(m, all), "Follow-up")
                            }
                        )
                    }
                    if (copyable) {
                        MenuItem(
                            "Copy as Markdown",
                            "copy",
                            {
                                close()
                                copyText(meetingMarkdown(m, all), "Meeting")
                            }
                        )
                    }
                    if (!c.hub.readOnly) {
                        MenuItem(
                            "Ask the agent",
                            "sparkle",
                            {
                                close()
                                c.hub.askCodex(meetingAsk(m, all, c.now), m.profile)
                            }
                        )
                    }
                    if (canRead) {
                        MenuItem(
                            if (reading) "Reading" else "Read again",
                            "sync",
                            {
                                close()
                                read()
                            },
                            enabled = !reading
                        )
                    }
                    if (hasNotes) MenuSeparator()
                    if (hasNotes) {
                        MenuItem(
                            "Delete notes",
                            "trash",
                            {
                                close()
                                c.actions.change(m, mapOf("notes" to ""), "Notes deleted")
                                notes.rewritten { "" }
                            },
                            danger = true
                        )
                    }
                }
            }
        }
        pageMeta(m).takeIf { it.isNotEmpty() }?.let { Text(it, style = Type.subheadline, color = av.fgMuted) }
        stateLine(m, c.now)?.let { line ->
            LRow(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp8)
            ) {
                Text(
                    line,
                    Modifier.weight(1f, fill = false),
                    style = Type.callout,
                    color = if (state == MState.Missing) av.warn else av.info
                )
                if (readText != null) {
                    Button(
                        if (reading) "Reading" else readText,
                        { read() },
                        size = ButtonSize.Sm,
                        enabled = !reading && !c.hub.readOnly
                    )
                }
                if (ahead && link != null && !isEvent(m)) {
                    Button(
                        "Join",
                        { uri.openUri(link) },
                        icon = "device-camera-video",
                        variant = ButtonVariant.Filled,
                        size = ButtonSize.Sm
                    )
                }
                if (state == MState.Missing && !c.hub.readOnly) {
                    Button(
                        "Dismiss",
                        { c.actions.change(m, mapOf("transcript" to "done"), "Transcript dismissed") },
                        size = ButtonSize.Sm
                    )
                }
            }
        }
    }
}

private fun LazyListScope.myActions(c: MeetingCtx, all: List<Row>) {
    val mine = all.filter { it.status == "open" || it.status == "done" }.sortedBy { if (it.status == "open") 0 else 1 }
    val count = actionCount(c.st.items, c.m)
    item { SectionHeader("My actions", if (count.total > 0) "${count.done} of ${count.total} done" else null) }
    actionGroup(mine, c)
}

private fun LazyListScope.reviewActions(c: MeetingCtx, review: List<Row>) {
    val actions = c.actions
    item {
        SectionHeader(
            "To review",
            review.size.toString(),
            action = {
                if (review.size > 1) {
                    Button(
                        "Confirm all",
                        {
                            review.forEach {
                                actions.edit(
                                    it,
                                    mapOf("status" to "open")
                                )
                            }
                            actions.undoable(
                                "${review.size} added to Today"
                            ) { review.forEach { r -> actions.edit(r, mapOf("status" to "suggested")) } }
                        },
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            }
        )
    }
    review.forEach { r -> item(key = "review:${r.key}") { ActionApproval(r, c) } }
}

private fun LazyListScope.meetingSummary(c: MeetingCtx, folds: MeetingFolds) {
    val m = c.m
    item {
        SectionHeader("Summary", action = {
            if (readable(m, c.now) && !c.hub.readOnly) SummaryFormatButton(c)
            Button("Pin", { folds.pinning.value = true }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        })
    }
    item { Markdown(m.str("summary").orEmpty(), Modifier.padding(horizontal = Tokens.listPad)) }
}

private fun LazyListScope.meetingPins(c: MeetingCtx) {
    val pins = pinsOf(c.st.items, listOf(c.m))
    item { SectionHeader("Pinned", pins.size.toString()) }
    item { PinList(pins, c.ops) }
}

// web SummaryFormat: reads the transcript again with a template's instructions, the series' last pick or a guess
// suggested.
@Composable
private fun SummaryFormatButton(c: MeetingCtx) {
    var open by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    Box {
        Button(
            if (busy) "Rewriting" else "Format",
            { open = true },
            variant = ButtonVariant.Plain,
            size = ButtonSize.Sm,
            icon = "chevron-down",
            enabled = !busy
        )
        Menu(open, { open = false }) {
            val suggested = templateFor(c.m, seriesOf(c.st.meetings, c.m), c.hub.summaryPicks())
            SUMMARY_TEMPLATES.forEach { (key, t) ->
                MenuItem(
                    t.label + if (key == suggested) " (suggested)" else "",
                    "list-unordered",
                    {
                        open = false
                        busy = true
                        c.hub.rewriteSummary(c.m, key) { busy = false }
                    }
                )
            }
        }
    }
}

private fun LazyListScope.meetingDecisions(c: MeetingCtx) {
    val decisions = jsonList(c.m.str("decisions"))
    item { SectionHeader("Decisions") }
    item {
        Group {
            decisions.forEachIndexed { i, d ->
                if (i > 0) Hairline()
                ExpandRow(d)
            }
        }
    }
}

private fun prepGroups(
    c: MeetingCtx,
    prior: List<Prior>,
    brief: Brief,
    theirs: List<String>,
    questions: List<Question>
): List<DigestGroup> {
    val meta = { x: Row -> "${meetingTitle(x)} · ${dayLabel(x.startsAt!!)}" }
    return listOf(
        DigestGroup(
            "actions",
            "Open actions",
            prior.flatMap { p ->
                p.open.map {
                    DigestLine(
                        shownTitle(it),
                        meta(p.meeting)
                    ) { c.onMeeting(p.meeting) }
                }
            },
            true
        ),
        DigestGroup(
            "decisions",
            "Decisions",
            prior.flatMap { p ->
                p.decisions.map {
                    DigestLine(
                        it.lineSequence().first(),
                        meta(p.meeting)
                    ) { c.onMeeting(p.meeting) }
                }
            },
            false
        ),
        DigestGroup(
            "questions",
            "Open questions",
            questions.map { q -> DigestLine(q.text, meta(q.meeting)) { c.onMeeting(q.meeting) } },
            true
        ),
        DigestGroup(
            "tasks",
            "Tasks",
            brief.tasks.flatMap { (person, rows) ->
                rows.map { r ->
                    DigestLine(
                        shownTitle(r),
                        person
                    ) { c.onTask(r) }
                }
            },
            true
        ),
        DigestGroup("theirs", "They took on", theirs.map { DigestLine(it) }, true),
        DigestGroup("claims", "Related claims", brief.claims.map { DigestLine(it.str("text") ?: "") }, true),
    ).filter { it.rows.isNotEmpty() }
}

private fun LazyListScope.meetingPrep(c: MeetingCtx, pr: PrepData) {
    item {
        val copyText = rememberCopyText()
        SectionHeader("Prep", action = {
            IconBtn("copy", "Copy agenda", {
                val mine = (pr.prior.flatMap { it.open } + pr.brief.tasks.flatMap { it.second }).map { shownTitle(it) }
                val agenda = agendaMarkdown(c.m, (pr.theirs + mine).distinct(), pr.questions.map { it.text })
                copyText(agenda, "Agenda")
            })
        })
    }
    pr.groups.forEach { g ->
        item(
            key = "prep-${g.outcome}"
        ) {
            GroupList(
                "prep:${c.m.key}:${g.outcome}",
                g,
                capOpen = true,
                plain = g.outcome == "theirs" || g.outcome == "claims"
            )
        }
    }
    if (pr.person != null && pr.between.isNotEmpty()) {
        item { SectionHeader("Between you and ${firstName(displayName(pr.person))}", pr.between.size.toString()) }
        item {
            val uri = LocalUriHandler.current
            Group {
                pr.between.forEachIndexed { i, b ->
                    if (i > 0) Hairline()
                    val href = safeHref(b.url)
                    ListRow(
                        b.title.ifEmpty { UNTITLED },
                        b.meta.ifEmpty { null },
                        onClick = (b.task?.let { t -> { c.onTask(t) } }) ?: href?.let { h -> { uri.openUri(h) } }
                    )
                }
                Hairline()
                ListRow("Open person", onClick = { c.onPerson(pr.person) })
            }
        }
    }
}

private fun makeAction(c: MeetingCtx, t: String): Row? {
    val w = parseWhen(t, c.now)
    return c.hub.codex.capture(stripWhen(t, w).ifEmpty { t }, "open", c.m.profile, w?.at, mapOf("meeting_id" to c.m.id))
}

@Composable
private fun NotesHeader(c: MeetingCtx, all: List<Row>) {
    val titles = all.filter { it.status == "open" || it.status == "done" }.map { shownTitle(it) }
    val lines = unmadeActions(c.m.str("notes") ?: "", titles) { t -> stripWhen(t, parseWhen(t, c.now)) }
    val label = if (lines.size == 1) "Add 1 action" else "Add ${lines.size} actions"
    SectionHeader(
        "My notes",
        action = if (lines.isEmpty()) {
            null
        } else {
            {
                Button(label, {
                    val made = lines.mapNotNull { makeAction(c, it) }
                    if (made.isNotEmpty()) {
                        c.actions.undoable(
                            "Added ${made.size} ${if (made.size == 1) "action" else "actions"}"
                        ) { made.forEach { c.hub.codex.update(it, mapOf("deleted" to true)) } }
                    }
                }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            }
        }
    )
}

@Composable
private fun NewActionField(c: MeetingCtx, newAction: MutableState<String>) {
    TextField(
        newAction.value,
        { newAction.value = it },
        Modifier.padding(horizontal = Tokens.listPad),
        singleLine = true,
        placeholder = "Add an action",
        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
            imeAction = androidx.compose.ui.text.input.ImeAction.Done
        ),
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = {
            val t = newAction.value.trim()
            if (t.isNotEmpty() && makeAction(c, t) != null) newAction.value = ""
        })
    )
}

private fun LazyListScope.meetingMore(c: MeetingCtx, state: MState, all: List<Row>, folds: MeetingFolds, transcript: Result<String?>?, reloadTranscript: () -> Unit, scrollFromEnd: (Int) -> Unit) {
    val m = c.m
    item { NewActionField(c, folds.newAction) }
    meetingContext(c, folds)
    val unassigned = all.filter { it.status == "unassigned" }
    item {
        Fold(
            "Unassigned",
            unassigned.size,
            folds.unassigned.value
        ) { folds.unassigned.value = !folds.unassigned.value }
    }
    if (folds.unassigned.value) actionGroup(unassigned, c)
    val others = othersOf(m)
    if (others.isNotEmpty()) {
        item { SectionHeader("Others took", others.size.toString()) }
        item {
            Group {
                others.forEachIndexed { i, o ->
                    if (i > 0) Hairline()
                    ListRow(o.what, o.who)
                }
            }
        }
    }
    val dismissed = all.filter { it.status == "dismissed" }
    item { Fold("Not mine", dismissed.size, folds.notMine.value) { folds.notMine.value = !folds.notMine.value } }
    if (folds.notMine.value) actionGroup(dismissed, c)
    val ask = !c.hub.readOnly
    if (state == MState.Done) {
        meetingTranscript(
            folds,
            transcript,
            reloadTranscript
        ) { k -> scrollFromEnd(if (ask) k + 1 else k) }
    }
    if (ask) item { AskField(c, all) }
}

@Composable
private fun AskField(c: MeetingCtx, all: List<Row>) {
    var q by rememberSaveable(c.m.id) { mutableStateOf("") }
    TextField(
        q,
        { q = it },
        Modifier.padding(horizontal = Tokens.listPad),
        singleLine = true,
        placeholder = "Ask about this meeting",
        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
            imeAction = androidx.compose.ui.text.input.ImeAction.Send
        ),
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSend = {
            val t = q.trim()
            if (t.isNotEmpty() && c.hub.askCodex(meetingAskText(t, c.m, all), c.m.profile)) q = ""
        })
    )
}

private fun LazyListScope.meetingContext(c: MeetingCtx, folds: MeetingFolds) {
    val st = c.st
    val m = c.m
    val now = c.now
    val prior = seriesOf(st.meetings, m)
    val repeats = prior.firstOrNull()?.let { seriesRepeats(m, it, now) }
    val undone = openAcrossSeries(st.items, prior).sortedBy { p -> prior.indexOfFirst { it.id == p.first.id } }
    val family = seriesMeetings(st.meetings, m.profile, seriesTitle(m.title), now)
    val people = peopleOf(m)
    item {
        Fold(
            "Context",
            listOf(prior.isNotEmpty(), family.size >= 2, people.isNotEmpty()).count { it },
            folds.context.value
        ) { folds.context.value = !folds.context.value }
    }
    if (!folds.context.value) return
    if (prior.isNotEmpty()) {
        seriesRows(
            prior,
            repeats,
            decisions = prior.take(
                PRIOR_DECISIONS
            ).flatMap { x ->
                jsonList(
                    x.str("decisions")
                ).map { it.trim() }.filter { it.isNotEmpty() }.map { x to it }
            },
            undone = undone,
            onMeeting = c.onMeeting
        )
    }
    if (family.size >= 2) {
        item {
            Group(
                Modifier.padding(top = Tokens.sp4)
            ) { ListRow("Series · ${family.size}", family[0].title, onClick = { c.onSeries(seriesKeyOf(m)) }) }
        }
    }
    if (people.isNotEmpty()) {
        item {
            Group(
                Modifier.padding(top = Tokens.sp4)
            ) {
                people.forEachIndexed { i, p ->
                    if (i > 0) Hairline()
                    ListRow(
                        displayName(p),
                        onClick = { c.onPerson(p) }
                    )
                }
            }
        }
    }
}

// The last transcript's marked lines and match starts, so recompositions and other folds do not re-scan it; only a new
// text or query does.
private var transcriptCache: Triple<String?, List<String>, Pair<List<List<Segment>>, List<Int>>>? = null

private fun markedTranscript(text: String?, words: List<String>): Pair<List<List<Segment>>, List<Int>> {
    transcriptCache?.let { (t, w, r) -> if (t === text && w == words) return r }
    val segments = text?.lines()?.filter { it.isNotBlank() }.orEmpty().map { markSegments(it, words) }
    val r = segments to segments.runningFold(0) { n, line -> n + line.count { it.hit } }
    transcriptCache = Triple(text, words, r)
    return r
}

// Only the Ask field follows the transcript, so a line is counted from the end of the list: k = 1 is the last line, in
// front of the closing spacer (meetingMore adds one when the Ask field shows).
private fun LazyListScope.meetingTranscript(
    folds: MeetingFolds,
    transcript: Result<String?>?,
    reload: () -> Unit,
    scrollFromEnd: (Int) -> Unit
) {
    val text = transcript?.getOrNull()?.takeIf { it.isNotEmpty() }
    val query = folds.transcriptQuery.value
    val words = queryWords(query)
    val (segments, starts) = markedTranscript(text, words)
    val count = starts.last()
    val cur = folds.transcriptCur.value
    val open = folds.transcriptOpen.value
    item {
        SectionHeader(
            "Transcript",
            count = if (!open && text != null && words.isNotEmpty()) matchLabel(count) else null,
            open = open,
            onToggle = { folds.transcriptOpen.value = !open }
        )
    }
    if (!open) return
    when {
        transcript == null -> item { Loading("Loading the transcript…") }
        transcript.isFailure -> item {
            EmptyState(
                "Could not load the transcript",
                transcript.exceptionOrNull()?.message,
                action = { Button("Retry", reload, size = ButtonSize.Sm) }
            )
        }
        text == null -> item { EmptyState("No transcript kept for this meeting") }
        else -> {
            val step = { dir: Int ->
                val n = stepMatch(cur, dir, count)
                folds.transcriptCur.value = n
                scrollFromEnd(segments.size - starts.indexOfLast { it <= n })
            }
            item {
                SearchField(
                    query,
                    {
                        folds.transcriptQuery.value = it
                        folds.transcriptCur.value = -1
                    },
                    "Search transcript"
                )
                if (query.isNotBlank()) {
                    LRow(
                        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(matchLabel(count), Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
                        IconBtn("arrow-up", "Previous match", { step(-1) }, enabled = count > 0)
                        IconBtn("arrow-down", "Next match", { step(1) }, enabled = count > 0)
                    }
                }
            }
            itemsIndexed(segments) { i, line ->
                val soft = SpanStyle(background = av.accentSoft)
                val strong = SpanStyle(background = av.primaryContainer, color = av.onPrimaryContainer)
                var k = 0
                val shown = buildAnnotatedString {
                    for (s in line) if (s.hit) {
                        withStyle(
                            if (starts[i] + k++ == cur) strong else soft
                        ) { append(s.text) }
                    } else {
                        append(s.text)
                    }
                }
                Text(
                    shown,
                    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                    style = Type.subheadline.copy(fontFamily = FontFamily.Default),
                    color = av.fgMuted
                )
            }
        }
    }
}

// web ActionRow ActionApproval: a suggested meeting action as an ApprovalCard, the task exactly as it will be added;
// Not now moves it to Not mine, Create adds it to Today, the pencil changes its title first.
@Composable
private fun ActionApproval(r: Row, c: MeetingCtx) {
    val title = shownTitle(r) ?: UNTITLED
    val owner = r.str("assignee")?.let { displayName(it) } ?: "Me"
    ApprovalCard(
        title = "Task from ${shownTitle(c.m) ?: "the meeting"}",
        text = title,
        act = "Create",
        onAct = { t ->
            if (t.isNotEmpty() && t != title) c.actions.edit(r, mapOf("title" to t))
            c.actions.accept(r)
        },
        modifier = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        facts = listOfNotNull(ApprovalFact("Owner", owner), r.at?.let { ApprovalFact("Due", whenText(it, c.now)) }),
        onNotNow = { c.actions.dismiss(r, "Moved to Not mine") }.takeUnless { c.hub.readOnly },
        onEdit = { t -> if (t.isNotEmpty()) c.actions.edit(r, mapOf("title" to t)) },
        busy = c.hub.readOnly,
    )
}
