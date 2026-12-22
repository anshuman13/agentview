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
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.overview.OVERDUE
import no.pradhan.agentview.nativeapp.codex.prepText
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.snoozeChoices
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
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
        clamp = if (onTask == null) Int.MAX_VALUE else ROW_TITLE_LINES,
        onClick = onTask?.let { { it(r) } },
        trailing = {
            if (primary != null) {
                Button(
                    primary.first,
                    primary.second,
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
