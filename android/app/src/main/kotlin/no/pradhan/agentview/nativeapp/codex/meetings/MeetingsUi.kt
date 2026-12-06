package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.resolveQuestion
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.QuestionList
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.bolded
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.OVERDUE
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.snoozeChoices
import no.pradhan.agentview.nativeapp.codex.tasks.DROPPED_META
import no.pradhan.agentview.nativeapp.codex.tasks.isDropped
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.rememberSettled

private const val SEARCH_SETTLE_MS = 300L

private const val PAGE_SIZE = 50

@Composable
internal fun MeetingListRow(
    m: Row,
    now: Long,
    noDay: Boolean = false,
    said: String? = null,
    marks: String = "",
    onNotes: (Row) -> Unit,
    onClick: () -> Unit
) {
    val live = isLive(m, now)
    val text = meetingRowMeta(m, now, noDay, said)
    val kept = if (hasRecording(m)) "Recorded" else if (hasNotes(m)) "Has notes" else null
    val meta = if (said != null && marks.isNotEmpty()) bolded(text, marks) else text
    val calendar = if (m.id.startsWith("cal:")) safeHref(m.str("calendar_url")) else null
    val uri = LocalUriHandler.current
    ListRow(
        if (marks.isEmpty()) {
            meetingTitle(
                m
            )
        } else {
            bolded(
                m.title ?: "",
                marks
            )
        },
        meta,
        state = when {
            live -> ({ Badge("Live", BadgeTone.Running) })
            kept != null -> ({ StatusDot(DotState.Faint, desc = kept) })
            else -> null
        },
        fitState = !live,
        onClick = onClick,
        menu = { close ->
            if (calendar != null) {
                MenuItem("Open calendar", "calendar", {
                    close()
                    uri.openUri(calendar)
                })
            }
            MenuItem("Notes", "edit", {
                close()
                onNotes(m)
            })
        }
    )
}

@Composable
private fun WaitingRowView(g: Waiting) {
    val copyText = rememberCopyText()
    val uri = LocalUriHandler.current
    val links = g.rows.mapNotNull { r -> safeHref(r.url)?.let { r.title to it } }
    ListRow(
        g.name,
        g.rows.joinToString(
            ", "
        ) { "${it.title} (${it.days}d)" },
        state = if (g.rows[0].late) {
            (
                {
                    Badge(
                        "Late",
                        BadgeTone.Failed
                    )
                }
                )
        } else {
            null
        },
        trailing = {
            Button(
                "Copy nudge",
                {
                    copyText(nudgeText(g), "Nudge")
                },
                variant = ButtonVariant.Plain,
                size = ButtonSize.Sm
            )
            if (links.isNotEmpty()) {
                MoreButton { close ->
                    links.forEach { (title, href) ->
                        MenuItem(
                            "Open $title",
                            "link-external",
                            {
                                close()
                                uri.openUri(href)
                            }
                        )
                    }
                }
            }
        }
    )
}

@Composable
fun MeetingsListPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    chips: Set<String>,
    decisions: Boolean,
    onChip: (String) -> Unit,
    onNotes: (Row) -> Unit,
    onOpen: (Row) -> Unit,
    onSaid: (Row, String) -> Unit
) {
    val resolved by hub.resolvedQuestions.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    var shown by rememberSaveable(query, chips.joinToString(), decisions) { mutableIntStateOf(PAGE_SIZE) }
    val minute = now / MINUTE_MS
    val mine = remember(st.meetings, profile) { liveRows(st.meetings.filter { matchesProfile(profile, it) }) }
    val marks = remember(query) { meetingSearchWords(query) }
    val settled = rememberSettled(marks, SEARCH_SETTLE_MS)
    val hits by produceState(emptyMap<String, String>(), settled, profile) {
        value = emptyMap()
        if (settled.isNotEmpty()) {
            value = attempt {
                hub.meetings.searchTranscripts(settled, profile)
            }.getOrDefault(emptyList()).let(::saidByKey)
        }
    }
    val said = if (settled == marks) hits else emptyMap()
    val found = remember(
        mine,
        st.items,
        chips,
        query,
        said,
        minute
    ) { searchMeetings(filterMeetings(mine, st.items, chips, now), query, said.keys, now) }
    val groups = remember(found, minute) { groupMeetings(found, now) }
    val log = remember(mine) { decisionLog(mine) }
    val people = remember(log) { decisionPeople(log) }
    var person by remember(decisions) { mutableStateOf("") }
    val who = if (person in people) person else ""
    val rows = remember(log, who) { decisionsWith(log, who) }
    val waiting = remember(st.items, st.briefs, profile, minute) { waitingByPerson(st.items, st.briefs, profile, now) }
    val questions = remember(mine, resolved, minute) { visibleQuestions(openQuestions(mine, now), resolved) }
    var questionsOpen by rememberSaveable { mutableStateOf(false) }
    var waitingOpen by rememberSaveable { mutableStateOf(false) }
    var earlierOpen by rememberSaveable { mutableStateOf(false) }
    val days = remember(mine, st.items, minute) { foldedDays(mine, st.items, now) }
    val more = { shown += PAGE_SIZE }
    LazyColumn(Modifier.fillMaxWidth()) {
        if (decisions) {
            decisionSections(rows, people, who, shown, now, { person = it }, more, onOpen)
            return@LazyColumn
        }
        item { SearchField(query, { query = it }, "Search meetings") }
        item {
            LazyRow(
                Modifier.padding(vertical = Tokens.sp2),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Tokens.listPad),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                items(MEETING_CHIPS) { c -> Chip(c, { onChip(c) }, on = c in chips) }
            }
        }
        val plain = query.isEmpty() && chips.isEmpty()
        if (plain) {
            daySections(days, RowCtx(now, onNotes, onOpen), earlierOpen, { earlierOpen = !earlierOpen }, shown, more)
            if (questions.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Open questions",
                        if (questionsOpen) null else questions.size.toString(),
                        open = questionsOpen,
                        onToggle = { questionsOpen = !questionsOpen }
                    )
                }
                if (questionsOpen) {
                    item { QuestionList(questions, now, onOpen) { hub.resolveQuestion(it, st.meetings, now) } }
                }
            }
            if (waiting.isNotEmpty()) {
                item {
                    SectionHeader(
                        "Waiting on",
                        if (waitingOpen) null else waiting.size.toString(),
                        open = waitingOpen,
                        onToggle = { waitingOpen = !waitingOpen }
                    )
                }
                if (waitingOpen) items(waiting) { WaitingRowView(it) }
            }
            item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            return@LazyColumn
        }
        val page = pastPage(groups, shown)
        for (g in page.groups) {
            item { SectionHeader(g.label) }
            items(g.rows, key = { "r" + it.key }) { m ->
                // A transcript hit opens the meeting at the matched words.
                val hit = said[m.key]
                MeetingListRow(m, now, noDay = true, said = hit, marks = marks, onNotes = onNotes) {
                    meetingRowOpenAt(hit, settled)?.let { onSaid(m, it) } ?: onOpen(m)
                }
            }
        }
        if (page.total > shown) item { ShowMore(page.total - shown, more) }
        if (groups.isEmpty()) item { NoMeetings(chips, query, onChip) }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

private fun LazyListScope.decisionSections(rows: List<Decision>, people: List<String>, who: String, shown: Int, now: Long, onPerson: (String) -> Unit, onMore: () -> Unit, onOpen: (Row) -> Unit) {
    item {
        val copyText = rememberCopyText()
        SectionHeader(
            "Decisions",
            rows.size.toString(),
            action = if (rows.isEmpty()) {
                null
            } else {
                (
                    {
                        IconBtn(
                            "copy",
                            "Copy as Markdown",
                            {
                                copyText(decisionsMarkdown(rows), "Decisions")
                            }
                        )
                    }
                    )
            }
        )
    }
    if (people.isNotEmpty()) item { Group { PersonPicker(people, who, onPerson) } }
    if (rows.isEmpty()) {
        item {
            EmptyState(
                if (who.isEmpty()) "No decisions yet" else "No decisions with this person",
                "Decisions come from the meeting summaries",
                icon = "check"
            )
        }
    } else {
        item {
            Group {
                rows.take(shown).forEachIndexed { i, d ->
                    if (i > 0) Hairline()
                    ListRow(
                        d.text,
                        "${meetingTitle(d.meeting)} · ${whenText(d.at, now)}",
                        onClick = { onOpen(d.meeting) }
                    )
                }
            }
            if (rows.size > shown) ShowMore(rows.size - shown, onMore)
        }
    }
}

@Composable
private fun PersonPicker(people: List<String>, who: String, onPerson: (String) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    ListRow("With", who.ifEmpty { "Everyone" }, onClick = { menu = true }, trailing = {
        Box {
            Chevron()
            Menu(menu, { menu = false }) {
                (listOf("") + people).forEach { p ->
                    MenuItem(
                        p.ifEmpty { "Everyone" },
                        if (p.isEmpty()) "organization" else "person",
                        {
                            menu = false
                            onPerson(p)
                        },
                        checked = who == p
                    )
                }
            }
        }
    })
}

class FoldedDays(
    val today: List<FoldEntry<Row>>,
    val week: List<FoldEntry<Row>>,
    val earlier: List<FoldEntry<Row>>,
    val earlierCount: Int
)

fun foldedDays(meetings: List<Row>, items: List<Row>, now: Long): FoldedDays {
    val series = inSeries(meetings)
    val facts = { m: Row -> foldFactsOf(m, items, series, now) }
    val d = meetingDays(meetings, now)
    return FoldedDays(foldByDay(d.today, facts), foldByDay(d.week, facts), foldByDay(d.earlier, facts), d.earlier.size)
}

// The default list (codex-streamline section 5): Today, Next 7 days, and the days before today under a collapsed
// Earlier group.
private fun LazyListScope.daySections(
    days: FoldedDays,
    row: RowCtx,
    earlierOpen: Boolean,
    onEarlier: () -> Unit,
    shown: Int,
    onMore: () -> Unit
) {
    item { SectionHeader("Today") }
    if (days.today.isEmpty()) item { EmptyState("No meetings today") }
    entries(days.today, true, row)
    if (days.week.isNotEmpty()) {
        item { SectionHeader("Next 7 days") }
        entries(days.week, false, row)
    }
    if (days.earlierCount > 0) {
        item {
            SectionHeader(
                "Earlier",
                if (earlierOpen) null else days.earlierCount.toString(),
                open = earlierOpen,
                onToggle = onEarlier
            )
        }
        if (earlierOpen) {
            entries(days.earlier.take(shown), false, row)
            if (days.earlier.size > shown) item { ShowMore(days.earlier.size - shown, onMore) }
        }
    }
}

private class RowCtx(val now: Long, val onNotes: (Row) -> Unit, val onOpen: (Row) -> Unit)

private fun entryKey(e: FoldEntry<Row>) = when (e) {
    is FoldEntry.Fold -> "f" + e.rows[0].key
    is FoldEntry.One -> "m" + e.m.key
}

private fun LazyListScope.entries(list: List<FoldEntry<Row>>, noDay: Boolean, c: RowCtx) {
    items(list, key = ::entryKey) { e ->
        when (e) {
            is FoldEntry.One -> MeetingListRow(e.m, c.now, noDay = noDay, onNotes = c.onNotes) {
                c.onOpen(e.m)
            }
            is FoldEntry.Fold -> FoldRow(e.rows, noDay, c)
        }
    }
}

// A day's routine meetings as one row that opens in place.
@Composable
private fun FoldRow(rows: List<Row>, noDay: Boolean, c: RowCtx) {
    var open by rememberSaveable(rows[0].key) { mutableStateOf(false) }
    val at = rows[0].startsAt!!
    Column {
        ListRow(
            foldLabel(rows.size),
            if (noDay) clock(at) else "${weekdayDate(at)}, ${clock(at)}",
            trailing = { AvIcon(if (open) "chevron-up" else "chevron-down", null, Tokens.icon) },
            onClick = { open = !open }
        )
        if (open) {
            rows.forEach { m ->
                MeetingListRow(m, c.now, noDay = noDay, onNotes = c.onNotes) { c.onOpen(m) }
            }
        }
    }
}

@Composable
private fun NoMeetings(chips: Set<String>, query: String, onChip: (String) -> Unit) {
    if (chips.isNotEmpty()) {
        EmptyState(
            "No meetings match",
            "Try fewer filters",
            icon = "calendar",
            small = false,
            hue = av.cMeeting,
            action = { Button("Clear filters", { chips.forEach(onChip) }, size = ButtonSize.Sm) }
        )
    } else {
        EmptyState(
            if (query.isNotEmpty()) "No meetings match" else "No past meetings yet",
            if (query.isNotEmpty()) {
                "Search covers titles, people, notes, summaries and decisions"
            } else {
                "Coming meetings are listed by day"
            },
            icon = "calendar",
            small = false,
            hue = av.cMeeting
        )
    }
}

@Composable
private fun ShowMore(n: Int, onClick: () -> Unit) =
    Button(
        "Show more ($n)",
        onClick,
        Modifier.padding(start = Tokens.listPad),
        variant = ButtonVariant.Plain,
        size = ButtonSize.Sm
    )

@Composable
fun ActionLine(
    r: Row,
    m: Row,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    from: String? = null,
    onTask: ((Row) -> Unit)? = null
) {
    val status = r.status ?: ""
    val at = r.at
    val late = status == "open" && at != null && at < now
    val rest = if (isDropped(r)) DROPPED_META else actionMeta(r, now, from)
    val primary: Pair<String, () -> Unit>? = when (status) {
        "open" -> "Done" to { actions.done(r) }
        "done" -> "Not done" to { actions.reopen(r) }
        "suggested" -> "Mine" to { actions.accept(r) }
        "unassigned" -> "Take it" to { actions.accept(r) }
        "dismissed" -> "Restore" to { actions.restore(r) }
        else -> null
    }
    ListRow(
        shownTitle(
            r
        ),
        rest,
        strike = status == "done",
        below = if (late) {
            (
                {
                    Badge(
                        OVERDUE,
                        BadgeTone.Failed
                    )
                }
                )
        } else {
            null
        },
        onClick = onTask?.let { { it(r) } },
        trailing = {
            if (primary != null) {
                Button(
                    primary.first,
                    primary.second,
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm,
                    enabled = !readOnly
                )
            }
            MoreButton { close -> ActionMenuItems(r, m, now, actions, readOnly, close, onTask) }
        }
    )
}

@Composable
fun ColumnScope.ActionMenuItems(
    r: Row,
    m: Row,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    close: () -> Unit,
    onEdit: ((Row) -> Unit)?,
    extra: @Composable ColumnScope.() -> Unit = {
    }
) {
    val copyText = rememberCopyText()
    val uri = LocalUriHandler.current
    var sub by remember(r.key) { mutableStateOf<String?>(null) }
    val cur = r.str("assignee")?.ifEmpty { null }
    val assign = { who: String? ->
        if (who != cur) {
            actions.change(
                r,
                mapOf("assignee" to who),
                "Assigned to ${who?.let { firstName(displayName(it)) } ?: "me"}"
            )
        }
    }
    val items = actionMenu(r.status ?: "")
    if (sub == "assign") {
        MenuItem("Me", "person", {
            close()
            assign(null)
        }, checked = cur == null)
        val people = peopleOf(m)
        (if (cur != null && cur !in people) listOf(cur) + people else people).forEach { n ->
            MenuItem(displayName(n), "person", {
                close()
                assign(n)
            }, checked = n == cur)
        }
    } else if (sub == "snooze") {
        snoozeChoices(now).forEach { s ->
            val to = s.at(now, r.profile)
            MenuItem("${s.label} · ${whenText(to, now)}", "clock", {
                close()
                actions.snooze(r, to)
            })
        }
    } else {
        if (items.notMine) {
            MenuItem(
                "Not mine",
                "circle-slash",
                {
                    close()
                    actions.dismiss(r, "Moved to Not mine")
                },
                enabled = !readOnly
            )
        }
        if (items.assign) MenuItem("Assign", "person", { sub = "assign" }, enabled = !readOnly)
        if (items.snooze) MenuItem("Snooze", "clock", { sub = "snooze" }, enabled = !readOnly)
        if (onEdit != null) {
            MenuItem("Edit", "edit", {
                close()
                onEdit(r)
            })
        }
        if (r.status == "open") {
            MenuItem("New Linear issue", "issues", {
                close()
                uri.openUri(linearIssue(r, m))
            })
        }
        // Approval card hook (assistant-streamline task 16): it shows draftFor(r, m) as the exact text, with Not now
        // and Send, in place of this copy.
        MenuItem(
            "Copy as message",
            "copy",
            {
                close()
                copyText(draftFor(r, m), "Message")
            }
        )
        extra()
        MenuItem("Delete", "trash", {
            close()
            actions.delete(r)
        }, danger = true, enabled = !readOnly)
    }
}
