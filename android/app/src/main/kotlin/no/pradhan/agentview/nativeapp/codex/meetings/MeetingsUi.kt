package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.resolveQuestion
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.codex.prepText
import no.pradhan.agentview.nativeapp.codex.snoozeChoices
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.shownRows

// Where the title of a row with a time starts.
internal val TimeText = Tokens.listPad + Tokens.timeW + Tokens.sp6

// What an empty Meetings page offers.
internal class MeetingStart(val takeNotes: () -> Unit, val retry: () -> Unit)

// The meeting that is on or comes next and the coming days, or what the filter picked instead (MeetingList.kt).
@Composable
internal fun MeetingsListPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    to: MeetingRoutes,
    start: MeetingStart
) {
    val view by hub.shell.meetingView.collectAsStateWithLifecycle()
    val minute = now / MINUTE_MS
    val mine = remember(st.meetings, profile) { st.meetings.filter { matchesProfile(profile, it) } }
    val list = remember(mine, st.items, minute) { meetingList(mine, st.items, now) }
    val none: @Composable () -> Unit = {
        if (list.empty && neverSynced(st)) NotLoaded(start.retry) else NoRows(view, list.empty, start.takeNotes)
    }
    when (view) {
        MeetingShow.Coming -> {
            val wait = remember(list, st.briefs) {
                list.card?.takeUnless(::isSolo)?.let { cardWait(waitsOf(it, mine, st.items, st.briefs, now)) }
            }
            val earlier = { hub.shell.meetingView.value = MeetingShow.Earlier }
            ComingUp(list, to, list.overToday(now), earlier, none) { m ->
                val prepare: () -> Unit = { hub.askCodex(askIn(st, prepText(m, now), m.profile), m.profile) }
                NextMeeting(m, now, wait, prepare) { to.open(m) }
            }
        }
        MeetingShow.Earlier -> Earlier(hub, list, to, none)
        MeetingShow.Questions -> {
            val resolved by hub.resolvedQuestions.collectAsStateWithLifecycle()
            val questions = remember(mine, resolved, minute) { visibleQuestions(openQuestions(mine, now), resolved) }
            Picked(hub, view, questions, ::questionKey, none) { q ->
                QuestionRow(q, now, to.open, RowLead.None) { hub.resolveQuestion(it, st.meetings, now) }
            }
        }
        MeetingShow.Decisions -> {
            val decided = remember(mine, minute) { allDecisions(mine, now) }
            Picked(hub, view, decided, { it.key }, none) { DecisionRow(it, now, to.open) }
        }
        MeetingShow.People -> {
            val people = remember(st.items, st.briefs, profile, minute) {
                waitingByPerson(st.items, st.briefs, profile, now)
            }
            Picked(hub, view, people, { it.name.lowercase() }, none) { NudgeRow(it, to.person) }
        }
    }
}

@Composable
private fun ComingUp(
    list: MeetingList,
    to: MeetingRoutes,
    over: Int,
    onEarlier: () -> Unit,
    none: @Composable () -> Unit,
    card: @Composable (Row) -> Unit
) {
    var all by rememberSaveable { mutableStateOf(false) }
    val total = list.days.sumOf { it.rows.size }
    val shown = shownRows(total, all, COMING_ROWS)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        list.card?.let { m -> item(key = "card") { card(m) } }
        dayRows(list.days, shown, list::comingLine, to)
        if (shown < total) more("Show ${total - shown} more") { all = true }
        if (over > 0) {
            item(key = "over") { MoreRow("Show $over earlier today", onEarlier, start = Tokens.listPad) }
        }
        if (!list.coming) item(key = "none") { none() }
    }
}

@Composable
private fun Earlier(hub: Hub, list: MeetingList, to: MeetingRoutes, none: @Composable () -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    val total = list.earlier.sumOf { it.rows.size }
    val shown = shownRows(total, all, EARLIER_ROWS)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        pickedChip(hub, MeetingShow.Earlier)
        dayRows(list.earlier, shown, list::earlierLine, to)
        if (shown < total) more("Show more") { all = true }
        if (total == 0) item(key = "none") { none() }
    }
}

@Composable
private fun <T> Picked(
    hub: Hub,
    view: MeetingShow,
    rows: List<T>,
    key: (T) -> String,
    none: @Composable () -> Unit,
    row: @Composable (T) -> Unit
) = LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
    pickedChip(hub, view)
    items(rows, key = { "row-${key(it)}" }) { row(it) }
    if (rows.isEmpty()) item(key = "none") { none() }
}

// Names what the filter picked; a tap goes back to Coming up.
private fun LazyListScope.pickedChip(hub: Hub, view: MeetingShow) = item(key = "picked") {
    Box(Modifier.padding(horizontal = Tokens.listPad)) {
        val clear = { hub.shell.meetingView.value = MeetingShow.Coming }
        Chip(view.label, clear, on = true, trailingIcon = "close", trailingLabel = "Clear")
    }
}

private fun LazyListScope.dayRows(days: List<MeetingDay>, shown: Int, line: (Row) -> String?, to: MeetingRoutes) =
    firstDays(days, shown).forEach { d ->
        item(key = "day-${d.label}") { GroupHeading(d.label) }
        items(d.rows, key = ::entryKey) { e -> EntryRow(e, line, to) }
    }

private fun LazyListScope.more(text: String, onOpen: () -> Unit) =
    item(key = "more") { MoreRow(text, onOpen, start = TimeText) }

private fun entryKey(e: FoldEntry<Row>) = when (e) {
    is FoldEntry.Fold -> "f" + e.rows[0].key
    is FoldEntry.One -> "m" + e.m.key
}

@Composable
private fun EntryRow(e: FoldEntry<Row>, line: (Row) -> String?, to: MeetingRoutes) = when (e) {
    is FoldEntry.One -> MeetingRow(e.m, line(e.m), to.notes) { to.open(e.m) }
    is FoldEntry.Fold -> RoutineRow(e.rows) { m -> MeetingRow(m, line(m), to.notes) { to.open(m) } }
}

@Composable
private fun NoRows(view: MeetingShow, noMeetings: Boolean, onNotes: () -> Unit) = when (view) {
    MeetingShow.Coming -> if (noMeetings) {
        EmptyState("No meetings yet", "Meetings from your calendar show here", small = false) {
            Button("Take notes", onNotes, variant = ButtonVariant.Filled)
        }
    } else {
        EmptyState("No meetings coming up", small = false)
    }
    MeetingShow.Earlier -> EmptyState("No earlier meetings", small = false)
    MeetingShow.Questions -> EmptyState("No open questions", small = false)
    MeetingShow.Decisions -> EmptyState("No decisions yet", small = false)
    MeetingShow.People -> EmptyState("You wait for nobody", small = false)
}

@Composable
private fun NotLoaded(onRetry: () -> Unit) = EmptyState(
    "Could not load the meetings",
    "Notes you wrote are kept on this phone",
    small = false
) { Button("Try again", onRetry, variant = ButtonVariant.Filled) }

// The header's filter icon and the sheet it opens.
@Composable
internal fun MeetingFilter(hub: Hub) {
    val view by hub.shell.meetingView.collectAsStateWithLifecycle()
    var open by remember { mutableStateOf(false) }
    val close = { open = false }
    IconBtn("list-filter", "Filter", { open = true }, on = view != MeetingShow.Coming)
    if (!open) return
    Sheet(close, "Show", padded = false, full = false, action = { IconBtn("close", "Close", close) }) {
        MeetingShow.entries.forEach { v ->
            ChoiceRow(v.label, checked = v == view, onClick = {
                close()
                hub.shell.meetingView.value = v
            })
        }
    }
}

// The long press of an action. Its ring and its page have the rest.
@Composable
internal fun ColumnScope.ActionMenu(r: Row, c: MeetingCtx, close: () -> Unit) {
    val copyText = rememberCopyText()
    val uri = LocalUriHandler.current
    var sub by remember(r.key) { mutableStateOf<String?>(null) }
    if (sub == "assign") return AssignItems(r, c, close)
    if (sub == "snooze") return SnoozeItems(r, c, close)
    val act = !c.hub.readOnly
    val items = actionMenu(r.status.orEmpty())

    @Composable
    fun item(text: String, icon: String, danger: Boolean = false, run: () -> Unit) = MenuItem(text, icon, {
        close()
        run()
    }, danger = danger)
    if (items.notMine && act) {
        item("Not mine", "circle-slash") { c.actions.dismiss(r, "Moved to Not mine") }
    }
    if (items.assign && act) MenuItem("Assign", "person", { sub = "assign" })
    if (items.snooze && act) MenuItem("Snooze", "clock", { sub = "snooze" })
    item("Copy as message", "copy") { copyText(draftFor(r, c.m), "Message") }
    if (r.status == "open") item("New Linear issue", "issues") { uri.openUri(linearIssue(r, c.m)) }
    if (act) {
        MenuSeparator()
        item("Delete", "trash", danger = true) { c.actions.delete(r) }
    }
}

@Composable
private fun ColumnScope.AssignItems(r: Row, c: MeetingCtx, close: () -> Unit) {
    val cur = r.str("assignee")?.ifEmpty { null }
    val assign = { who: String? ->
        close()
        val to = who?.let { firstName(displayName(it)) } ?: "me"
        if (who != cur) c.actions.change(r, mapOf("assignee" to who), "Assigned to $to")
    }
    MenuItem("Me", "person", { assign(null) }, checked = cur == null)
    val people = peopleOf(c.m)
    (if (cur != null && cur !in people) listOf(cur) + people else people).forEach { n ->
        MenuItem(displayName(n), "person", { assign(n) }, checked = n == cur)
    }
}

@Composable
private fun ColumnScope.SnoozeItems(r: Row, c: MeetingCtx, close: () -> Unit) = snoozeChoices(c.now).forEach { s ->
    val to = s.at(c.now, r.profile)
    MenuItem("${s.label} · ${whenText(to, c.now)}", "clock", {
        close()
        c.actions.snooze(r, to)
    })
}
