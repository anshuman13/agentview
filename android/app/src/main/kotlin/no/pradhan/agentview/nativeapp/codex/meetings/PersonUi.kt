package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.rememberCopyText
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.resolveQuestion
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PinList
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.pinsOf
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.taskRing
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowText
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.doneSwipe
import no.pradhan.agentview.nativeapp.ui.itemGroup

// What the page of a person knows, from the meetings, tasks, messages and claims with their name.
private class Person(st: CodexState, val name: String, now: Long, resolved: List<String>) {
    val meetings = meetingsWith(st.meetings, name)
    val shown = nameOf(st.meetings, name)
    val email = personEmail(name, meetings)
    val inbox = personInbox(name, st.items, st.chats, unanswered(st.briefs))
    val waiting = (inbox.asks + inbox.promises).distinctBy { it.key }
    val tasks = personTasks(st.items, name)
    val commitments = commitmentsOf(st.meetings, name)
    val claims = claimsMentioning(st.facts, name)
    val pins = pinsOf(st.items, meetings)
    val questions = visibleQuestions(openQuestions(meetings, now), resolved)
    val pages = st.pages.associate { it.id to it.title }

    val markdown get() = personMarkdown(name, commitments, questions, tasks, pins, meetings, claims)
}

// The groups of the page that show all their rows.
private class PersonFolds(private val keys: List<String>, val open: (String) -> Unit) {
    fun has(key: String) = key in keys
}

// Everything with one person: what they wait for, what you wait for, and the meetings.
@Composable
internal fun PersonPage(hub: Hub, st: CodexState, name: String, now: Long, does: PersonDoes, to: MeetingMoves) {
    val resolved by hub.resolvedQuestions.collectAsStateWithLifecycle()
    val p = remember(st, name, resolved, now / MINUTE_MS) { Person(st, name, now, resolved) }
    var opened by rememberSaveable(name) { mutableStateOf(emptyList<String>()) }
    val folds = PersonFolds(opened) { opened += it }
    val copyText = rememberCopyText()
    Column(Modifier.fillMaxSize()) {
        PageHeader(p.shown, onBack = to.back) {
            IconBtn("copy", "Copy as Markdown", { copyText(p.markdown, firstName(p.shown)) })
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
            p.email?.let { item(key = "email") { HeadLine(it) } }
            group("Waits for you", p.waiting, { it.key }, folds) { AskRow(it, now, hub.readOnly, does, to) }
            p.inbox.dm?.let { dm -> item(key = "dm") { DmRow(dm, now) } }
            group("Unanswered mail", p.inbox.mail, { it.url.orEmpty() + it.sentAt }, folds) { MailRow(it, now) }
            group("Open tasks", p.tasks, { it.key }, folds) { r ->
                TaskRowView(r, now, does.actions) { to.task(r) }
            }
            group("Promised", p.commitments, { "${it.meeting.key}:${it.what}" }, folds) { c ->
                ItemRow(c.what, { to.meeting(c.meeting) }, RowLead.Blank, line = meetingTitle(c.meeting))
            }
            group("Open questions", p.questions, ::questionKey, folds) { q ->
                QuestionRow(q, now, to.meeting) { hub.resolveQuestion(it, st.meetings, now) }
            }
            if (p.pins.isNotEmpty()) {
                item(key = "pinned") { SectionHeader("Pinned") }
                item(key = "pins") {
                    PinList(p.pins, does.ops) { r ->
                        p.meetings.firstOrNull { it.profile == r.profile && it.id == r.meetingId }?.let(to.meeting)
                    }
                }
            }
            group("Meetings", p.meetings, { it.key }, folds, TimeText) { m ->
                MeetingRow(m, m.startsAt?.let { dayWord(m, now) }, does.notes) { to.meeting(m) }
            }
            group("Library", p.claims, { it.key }, folds) { f ->
                ItemRow(f.str("text").orEmpty(), { does.claim(f) }, RowLead.Blank, line = p.pages[f.str("page_id")])
            }
        }
    }
}

// What a row of the page does beyond opening a meeting or a task.
internal class PersonDoes(
    val actions: TaskActions,
    val ops: CodexOps,
    val claim: (Row) -> Unit,
    val notes: (Row) -> Unit
)

private fun <T> LazyListScope.group(
    title: String,
    rows: List<T>,
    key: (T) -> String,
    folds: PersonFolds,
    start: Dp = RowText,
    row: @Composable (T) -> Unit
) = itemGroup(title, rows, { "$title:${key(it)}" }, folds.has(title), { folds.open(title) }, start = start, row = row)

@Composable
private fun DmRow(dm: Row, now: Long) {
    val uri = LocalUriHandler.current
    val href = safeHref(dm.str("url"))
    ItemRow(
        dm.str("summary").orEmpty().substringBefore('\n').ifEmpty { "Slack DM" },
        { if (href != null) uri.openUri(href) },
        RowLead.Blank,
        line = "Slack DM",
        time = dm.long("last_at")?.let { agoShort(it, now) }
    )
}

// What the person asked you for. The ring and a swipe right are Done; a long press opens where it was asked.
@Composable
private fun AskRow(r: Row, now: Long, readOnly: Boolean, does: PersonDoes, to: MeetingMoves) {
    val uri = LocalUriHandler.current
    val source = if (r.source == "gmail") "Gmail" else "Slack"
    val href = safeHref(r.sourceUrl)
    val done = doneSwipe { does.actions.done(r) }.takeUnless { readOnly }
    ItemRow(
        shownTitle(r),
        { to.task(r) },
        RowLead.Ring(taskRing(r)),
        line = source,
        time = agoShort(r.updatedAt, now),
        onRing = done?.onSwipe,
        start = done,
        menu = if (href == null) {
            null
        } else {
            { close ->
                MenuItem("Open in $source", "link-external", {
                    close()
                    uri.openUri(href)
                })
            }
        }
    )
}

@Composable
private fun MailRow(w: Unanswered, now: Long) {
    val uri = LocalUriHandler.current
    val href = safeHref(w.url)
    ItemRow(
        w.subject,
        { if (href != null) uri.openUri(href) },
        RowLead.Blank,
        time = agoShort(w.sentAt, now)
    )
}

// The earlier meetings of a series: what came up again, what was decided and what is still open.
internal fun LazyListScope.seriesRows(
    prior: List<Row>,
    repeats: Repeats?,
    decisions: List<Pair<Row, String>>,
    undone: List<Pair<Row, Row>>,
    onMeeting: (Row) -> Unit
) {
    val last = prior[0]
    val date = { x: Row -> dayLabel(x.startsAt!!) }
    val again = repeats?.decisions.orEmpty().map { it to "Decided again, also on ${date(last)}" } +
        repeats?.questions.orEmpty().map { it to "Asked again, also on ${date(last)}" }
    val rows = again.map { (t, line) -> Triple(t, line, last) } +
        decisions.map { (x, t) -> Triple(t, "Decided ${date(x)}", x) } +
        undone.map { (x, r) -> Triple(shownTitle(r), "Still open from ${date(x)}", x) }
    item(key = "series-last") { Pending("${prior.size} earlier, last on ${date(last)}") }
    itemsIndexed(rows, key = { i, _ -> "series-row-$i" }) { _, (title, line, meeting) ->
        ItemRow(title, { onMeeting(meeting) }, RowLead.Blank, line = line)
    }
}
