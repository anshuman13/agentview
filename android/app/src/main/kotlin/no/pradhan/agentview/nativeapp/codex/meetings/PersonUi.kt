package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.app.resolveQuestion
import no.pradhan.agentview.nativeapp.codex.AddPoint
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PinList
import no.pradhan.agentview.nativeapp.codex.PointList
import no.pradhan.agentview.nativeapp.codex.QuestionList
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.pinsOf
import no.pradhan.agentview.nativeapp.codex.pointsOf
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SerifTitle
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import androidx.compose.foundation.layout.Row as LRow

@Composable
fun PersonPage(
    hub: Hub,
    st: CodexState,
    name: String,
    now: Long,
    actions: TaskActions,
    ops: CodexOps,
    onMeeting: (Row) -> Unit,
    onClaim: (Row) -> Unit,
    onTask: (Row) -> Unit,
    onNotes: (Row) -> Unit
) {
    val mine = remember(st.meetings, name) { meetingsWith(st.meetings, name) }
    val inbox =
        remember(st.items, st.chats, st.briefs, name) { personInbox(name, st.items, st.chats, unanswered(st.briefs)) }
    val waiting = remember(inbox) { (inbox.asks + inbox.promises).distinctBy { it.key } }
    val shown = remember(st.meetings, name) { nameOf(st.meetings, name) }
    val email = remember(mine, name) { personEmail(name, mine) }
    val commitments = remember(st.meetings, name) { commitmentsOf(st.meetings, name) }
    val claims = remember(st.facts, name) { claimsMentioning(st.facts, name) }
    val tasks = remember(st.items, name) { personTasks(st.items, name) }
    val titles = remember(st.pages) { st.pages.associate { it.id to it.title } }
    var all by rememberSaveable(name) { mutableStateOf(false) }
    var allTasks by rememberSaveable(name, "tasks") { mutableStateOf(false) }
    var allWaiting by rememberSaveable(name, "waiting") { mutableStateOf(false) }
    var allMail by rememberSaveable(name, "mail") { mutableStateOf(false) }
    var allCommitments by rememberSaveable(name, "commitments") { mutableStateOf(false) }
    var allClaims by rememberSaveable(name, "claims") { mutableStateOf(false) }
    var adding by rememberSaveable(name, "adding") { mutableStateOf(false) }
    val points = remember(st.items, name) { pointsOf(st.items, name) }
    val pins = remember(st.items, mine) { pinsOf(st.items, mine) }
    val resolved by hub.resolvedQuestions.collectAsStateWithLifecycle()
    val questions = remember(mine, resolved, now / 60_000) { visibleQuestions(openQuestions(mine, now), resolved) }
    LazyColumn(Modifier.fillMaxWidth()) {
        item {
            PersonHead(hub, shown, email, mine.size) {
                personMarkdown(name, commitments, questions, tasks, points, pins, mine, claims)
            }
        }
        inbox.dm?.let { dm -> dmSection(dm, now) }
        foldedSection("Waiting on you", waiting, allWaiting, {
            allWaiting = true
        }) { r -> WaitingAsk(r, now, hub.readOnly, actions, onTask) }
        foldedSection("Unanswered mail", inbox.mail, allMail, { allMail = true }) { w -> MailRow(w, now) }
        foldedSection(
            "Open tasks",
            tasks,
            allTasks,
            { allTasks = true }
        ) { r -> TaskRowView(r, now, actions) { onTask(r) } }
        foldedSection("Commitments", commitments, allCommitments, {
            allCommitments = true
        }) { c -> ListRow(c.what, meetingTitle(c.meeting), onClick = { onMeeting(c.meeting) }) }
        if (points.isNotEmpty() || adding) {
            item { SectionHeader("Raise with ${firstName(shown)}", points.size.toString()) }
            if (points.isNotEmpty()) {
                item {
                    PointList(
                        points,
                        st.meetings,
                        now,
                        person = false,
                        showMeeting = true,
                        ops = ops
                    )
                }
            }
            item { AddPoint(name, mine.firstOrNull()?.profile ?: WORK, ops) }
        } else {
            item { Group(Modifier.padding(top = Tokens.sp4)) { ListRow("Add point", onClick = { adding = true }) } }
        }
        if (questions.isNotEmpty()) {
            item { SectionHeader("Open questions", questions.size.toString()) }
            item { QuestionList(questions, now, onMeeting) { hub.resolveQuestion(it, st.meetings, now) } }
        }
        if (pins.isNotEmpty()) {
            item { SectionHeader("Pinned", pins.size.toString()) }
            item {
                PinList(
                    pins,
                    ops
                ) { r -> mine.firstOrNull { it.profile == r.profile && it.id == r.meetingId }?.let(onMeeting) }
            }
        }
        item { SectionHeader("Meetings", mine.size.toString()) }
        if (mine.isEmpty()) {
            item { EmptyState("No meetings", icon = "calendar", hue = av.cMeeting) }
        } else {
            foldedRows(mine, all, {
                all = true
            }) { m -> MeetingListRow(m, now, showProfile = false, onNotes = onNotes) { onMeeting(m) } }
        }
        foldedSection("In the wiki", claims, allClaims, {
            allClaims = true
        }) { f -> ListRow(f.str("text") ?: "", f.str("page_id")?.let { titles[it] }, onClick = { onClaim(f) }) }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

@Composable
private fun PersonHead(hub: Hub, shown: String, email: String?, meetings: Int, markdown: () -> String) {
    val clip = LocalClipboardManager.current
    LRow(
        Modifier.padding(start = Tokens.sp8, end = Tokens.sp4, top = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(shown, Modifier.weight(1f), style = SerifTitle)
        IconBtn("copy", "Copy as Markdown", {
            clip.setText(AnnotatedString(markdown()))
            hub.notice.value = "${firstName(shown)} copied"
        })
    }
    Text(
        listOfNotNull(email, plural(meetings, "meeting")).joinToString(" · "),
        Modifier.padding(horizontal = Tokens.sp8, vertical = Tokens.sp2),
        style = Type.subheadline,
        color = av.fgMuted
    )
}

private fun LazyListScope.dmSection(dm: Row, now: Long) {
    item { SectionHeader("Slack DM") }
    item {
        val uri = LocalUriHandler.current
        val href = safeHref(dm.str("url"))
        Group {
            ListRow(
                (dm.str("summary") ?: "").substringBefore('\n').ifEmpty {
                    "Slack DM"
                },
                dm.long("last_at")?.let { agoShort(it, now, " ago") },
                onClick = href?.let { h -> { uri.openUri(h) } }
            )
        }
    }
}

@Composable
private fun WaitingAsk(r: Row, now: Long, readOnly: Boolean, actions: TaskActions, onTask: (Row) -> Unit) {
    val uri = LocalUriHandler.current
    val source = if (r.source == "gmail") "Gmail" else "Slack"
    val href = safeHref(r.sourceUrl)
    ListRow(
        shownTitle(r),
        "$source · ${agoShort(r.updatedAt, now, " ago")}",
        state = if (r.status == "suggested") ({ Badge("To review", BadgeTone.Waiting) }) else null,
        trailing = if (readOnly) {
            null
        } else {
            (
                {
                    Button("Done", { actions.done(r) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                }
                )
        },
        menu = { dismiss ->
            MenuItem("Open", "arrow-right", {
                dismiss()
                onTask(r)
            })
            if (href != null) {
                MenuItem("Open in $source", "link", {
                    dismiss()
                    uri.openUri(href)
                })
            }
        },
        onClick = { onTask(r) },
    )
}

@Composable
private fun MailRow(w: Unanswered, now: Long) {
    val uri = LocalUriHandler.current
    ListRow(
        w.subject,
        "sent ${agoShort(w.sentAt, now, " ago")}",
        onClick = safeHref(w.url)?.let { h ->
            {
                uri.openUri(h)
            }
        }
    )
}

// A header with the count, then the first five rows and a Show all button.
private fun <T> LazyListScope.foldedSection(
    title: String,
    rows: List<T>,
    all: Boolean,
    onAll: () -> Unit,
    row: @Composable (T) -> Unit
) {
    if (rows.isEmpty()) return
    item { SectionHeader(title, rows.size.toString()) }
    foldedRows(rows, all, onAll, row)
}

private fun <T> LazyListScope.foldedRows(rows: List<T>, all: Boolean, onAll: () -> Unit, row: @Composable (T) -> Unit) = item {
    Group {
        (if (all) rows else rows.take(5)).forEachIndexed { i, r ->
            if (i > 0) Hairline()
            row(r)
        }
    }
    if (!all && rows.size > 5) ShowAll(rows.size, onAll)
}

@Composable
internal fun ShowAll(n: Int, onClick: () -> Unit) =
    Button(
        "Show all $n",
        onClick,
        Modifier.padding(start = Tokens.listPad),
        variant = ButtonVariant.Plain,
        size = ButtonSize.Sm
    )

internal fun LazyListScope.seriesRows(prior: List<Row>, repeats: Repeats?, decisions: List<Pair<Row, String>>, undone: List<Pair<Row, Row>>, onMeeting: (Row) -> Unit) {
    val last = prior[0]
    val date = { x: Row -> dayLabel(x.startsAt!!) }
    val again = repeats?.let { r ->
        r.decisions.map {
            it to "Decided again, also on ${date(last)}"
        } + r.questions.map { it to "Asked again, also on ${date(last)}" }
    } ?: emptyList()
    item { SectionHeader("Series", again.size.takeIf { it > 0 }?.toString()) }
    item { Pending("${prior.size} earlier, last on ${date(last)}") }
    if (again.isNotEmpty()) {
        item {
            Group {
                again.forEachIndexed { i, (t, meta) ->
                    if (i > 0) Hairline()
                    ListRow(t, meta, lines = 2, onClick = { onMeeting(last) })
                }
            }
        }
    }
    if (decisions.isNotEmpty()) {
        item {
            Group(Modifier.padding(top = Tokens.sp4)) {
                decisions.forEachIndexed { i, (x, t) ->
                    if (i > 0) Hairline()
                    ListRow(t, "Decided ${date(x)}", lines = 2, onClick = { onMeeting(x) })
                }
            }
        }
    }
    if (undone.isNotEmpty()) {
        item {
            Group(Modifier.padding(top = Tokens.sp4)) {
                undone.forEachIndexed { i, (x, r) ->
                    if (i > 0) Hairline()
                    ListRow(shownTitle(r), "Still open from ${date(x)}", lines = 2, onClick = { onMeeting(x) })
                }
            }
        }
    }
}
