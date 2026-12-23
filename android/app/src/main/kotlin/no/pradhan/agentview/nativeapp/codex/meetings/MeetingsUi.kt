package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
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
import no.pradhan.agentview.nativeapp.codex.prepText
import no.pradhan.agentview.nativeapp.codex.snoozeChoices
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.shownRows

// Where the title of a row with a time starts.
internal val TimeText = Tokens.listPad + Tokens.timeW + Tokens.sp6

// Which parts of the list are open.
private class OpenParts(private val keys: List<String>, val open: (String) -> Unit) {
    fun has(key: String) = key in keys
}

private const val COMING = "coming"
private const val EARLIER = "Earlier"

// The meeting that is on or comes next, the coming days, and what is over (MeetingList.kt). Open questions and whom you
// wait for are one muted line each until they are opened.
@Composable
internal fun MeetingsListPage(hub: Hub, st: CodexState, profile: String?, now: Long, to: MeetingRoutes) {
    val resolved by hub.resolvedQuestions.collectAsStateWithLifecycle()
    val minute = now / MINUTE_MS
    val mine = remember(st.meetings, profile) { st.meetings.filter { matchesProfile(profile, it) } }
    val list = remember(mine, st.items, minute) { meetingList(mine, st.items, now) }
    val wait = remember(list, st.briefs) {
        list.card?.takeUnless(::isSolo)?.let { cardWait(waitsOf(it, mine, st.items, st.briefs, now)) }
    }
    val waiting = remember(st.items, st.briefs, profile, minute) { waitingByPerson(st.items, st.briefs, profile, now) }
    val questions = remember(mine, resolved, minute) { visibleQuestions(openQuestions(mine, now), resolved) }
    var opened by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val parts = OpenParts(opened) { opened += it }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        list.card?.let { m ->
            item(key = "card") {
                val prepare: () -> Unit = { hub.askCodex(askIn(st, prepText(m, now), m.profile), m.profile) }
                NextMeeting(m, now, wait, prepare) { to.open(m) }
            }
        }
        comingSection(list, parts, to)
        earlierSection(list, now, parts, to)
        if (list.empty) item(key = "none") { EmptyState("No meetings yet", small = false) }
        quietGroup("Open questions", plural(questions.size, "open question"), questions, ::questionKey, parts) { q ->
            QuestionRow(q, now, to.open) { hub.resolveQuestion(it, st.meetings, now) }
        }
        val people = "${plural(waiting.size, "person", "people")} you wait for"
        quietGroup("You wait for", people, waiting, { it.name.lowercase() }, parts) { g ->
            NudgeRow(g, to.person)
        }
    }
}

private fun LazyListScope.comingSection(list: MeetingList, parts: OpenParts, to: MeetingRoutes) {
    val total = list.days.sumOf { it.rows.size }
    val shown = shownRows(total, parts.has(COMING), COMING_ROWS)
    firstDays(list.days, shown).forEach { d ->
        item(key = "day-${d.label}") { GroupHeading(d.label) }
        items(d.rows, key = ::entryKey) { e -> EntryRow(e, null, list::comingLine, to) }
    }
    if (shown < total) {
        item(key = "more-$COMING") { MoreRow("Show ${total - shown} more", { parts.open(COMING) }, start = TimeText) }
    }
}

private fun LazyListScope.earlierSection(list: MeetingList, now: Long, parts: OpenParts, to: MeetingRoutes) = itemGroup(
    EARLIER,
    list.earlier,
    ::entryKey,
    parts.has(EARLIER),
    { parts.open(EARLIER) },
    limit = EARLIER_ROWS,
    start = TimeText,
    more = { "Show all" }
) { e -> EntryRow(e, now, list::earlierLine, to) }

private fun entryKey(e: FoldEntry<Row>) = when (e) {
    is FoldEntry.Fold -> "f" + e.rows[0].key
    is FoldEntry.One -> "m" + e.m.key
}

// past is the time now for a meeting that is over, whose line says the day; a coming one is under its day.
@Composable
private fun EntryRow(e: FoldEntry<Row>, past: Long?, line: (Row) -> String?, to: MeetingRoutes) = when (e) {
    is FoldEntry.One -> MeetingRow(e.m, line(e.m), to.notes) { to.open(e.m) }
    is FoldEntry.Fold -> RoutineRow(e.rows, past?.let { pastDay(e.rows[0], it) }) { m ->
        MeetingRow(m, line(m), to.notes) { to.open(m) }
    }
}

private fun <T> LazyListScope.quietGroup(
    title: String,
    count: String,
    rows: List<T>,
    key: (T) -> String,
    parts: OpenParts,
    row: @Composable (T) -> Unit
) {
    if (rows.isEmpty()) return
    if (parts.has(title)) {
        item(key = "group-$title") { GroupHeading(title) }
        items(rows, key = { "$title-${key(it)}" }) { row(it) }
    } else {
        item(key = "more-$title") { MoreRow("Show $count", { parts.open(title) }, start = Tokens.listPad) }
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
