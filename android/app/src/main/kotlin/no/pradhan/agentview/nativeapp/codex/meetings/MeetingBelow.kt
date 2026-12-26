package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.codex.DigestGroup
import no.pradhan.agentview.nativeapp.codex.DigestLine
import no.pradhan.agentview.nativeapp.codex.GroupList
import no.pradhan.agentview.nativeapp.codex.PinList
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.meetingAskText
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.pinsOf
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.plural

// What a meeting's page has under Show links, series and more, from what the last meetings left to the transcript.

private const val PRIOR_DECISIONS = 3

// What is known before the meeting and is not already under who waits for what.
internal fun prepGroups(
    c: MeetingCtx,
    prior: List<Prior>,
    brief: Brief,
    questions: List<Question>,
    waits: Waits
): List<DigestGroup> {
    val shown = (waits.fromYou + waits.fromThem).mapNotNull { it.task?.key }.toSet()
    val from = { x: Row -> "${meetingTitle(x)} · ${dayLabel(x.startsAt ?: x.updatedAt)}" }
    val decisions = prior.flatMap { p ->
        p.decisions.map { DigestLine(it.lineSequence().first(), from(p.meeting)) { c.to.meeting(p.meeting) } }
    }
    val tasks = brief.tasks.flatMap { (person, rows) ->
        rows.filter { it.key !in shown }.map { r -> DigestLine(taskTitle(r), displayName(person)) { c.to.task(r) } }
    }
    val asked = questions.map { q -> DigestLine(q.text, from(q.meeting)) { c.to.meeting(q.meeting) } }
    return listOf(
        DigestGroup("decisions", "Decided before", decisions, false),
        DigestGroup("questions", "Open questions", asked, false),
        DigestGroup("tasks", "Tasks", tasks, false),
        DigestGroup("claims", "Related claims", brief.claims.map { DigestLine(it.str("text") ?: "") }, false)
    ).filter { it.rows.isNotEmpty() }
}

internal fun LazyListScope.meetingBelow(c: MeetingCtx, v: MeetingView, scroll: MeetingScroll) {
    val folds = v.folds
    v.prep?.let { prepSections(c, it) }
    val pins = pinsOf(c.st.items, listOf(c.m))
    if (pins.isNotEmpty()) {
        item(key = "pinned") { GroupHeading("Pinned") }
        item(key = "pins") { PinList(pins, c.ops) }
    }
    linkSection(linksOf(c.m))
    item(key = "new-action") { NewActionField(c, folds) }
    meetingContext(c, v.state == MState.Upcoming || v.state == MState.Live, folds)
    foldedActions("Unassigned", UNASSIGNED, v.all.filter { it.status == "unassigned" }, c, folds)
    val others = othersOf(c.m)
    if (others.isNotEmpty()) bulletSection("Others took", others.map { "${displayName(it.who)}: ${it.what}" })
    foldedActions("Not mine", NOT_YOURS, v.all.filter { it.status == "dismissed" }, c, folds)
    val ask = !c.hub.readOnly
    if (v.state == MState.Done) meetingTranscript(v) { k -> scroll.fromEnd(if (ask) k + 1 else k) }
    if (ask) item(key = "ask") { AskField(c, v.all) }
}

private fun LazyListScope.prepSections(c: MeetingCtx, prep: MeetingPrep) {
    prep.groups.forEach { g ->
        item(key = "prep-${g.outcome}") {
            Column { GroupList("prep:${c.m.key}:${g.outcome}", g, capOpen = true, plain = g.outcome == "claims") }
        }
    }
    val dm = prep.dm ?: return
    item(key = "dm") {
        val uri = LocalUriHandler.current
        val href = safeHref(dm.str("url"))
        ItemRow(
            dm.str("summary").orEmpty().substringBefore("\n"),
            { if (href != null) uri.openUri(href) },
            RowLead.Blank,
            line = "Slack DM"
        )
    }
}

private fun LazyListScope.foldedActions(
    title: String,
    key: String,
    rows: List<Row>,
    c: MeetingCtx,
    folds: MeetingFolds
) {
    item(key = key) { Fold(title, rows.size, folds.isOpen(key)) { folds.toggle(key) } }
    if (folds.isOpen(key)) rows.forEach { r -> item(key = "$key:${r.key}") { ActionRow(r, c) } }
}

// The earlier meetings of the series and the people. After a meeting the way to the series is under the page.
private fun LazyListScope.meetingContext(c: MeetingCtx, ahead: Boolean, folds: MeetingFolds) {
    val m = c.m
    val prior = seriesOf(c.st.meetings, m)
    val family = seriesMeetings(c.st.meetings, m.profile, seriesTitle(m.title), c.now)
    val leads = ahead && family.size >= 2
    val people = peopleOf(m)
    val filled = listOf(prior.isNotEmpty(), leads, people.isNotEmpty()).count { it }
    item(key = CONTEXT) { Fold("Series and people", filled, folds.isOpen(CONTEXT)) { folds.toggle(CONTEXT) } }
    if (!folds.isOpen(CONTEXT)) return
    if (prior.isNotEmpty()) {
        seriesRows(
            prior,
            seriesRepeats(m, prior.first(), c.now),
            decisions = prior.take(PRIOR_DECISIONS).flatMap { x ->
                jsonList(x.str("decisions")).map { it.trim() }.filter { it.isNotEmpty() }.map { x to it }
            },
            undone = openAcrossSeries(c.st.items, prior).sortedBy { p -> prior.indexOfFirst { it.id == p.first.id } },
            onMeeting = c.to.meeting
        )
    }
    if (leads) {
        item(key = "series") {
            ItemRow(
                "The whole series",
                { c.to.series(seriesKeyOf(m)) },
                RowLead.Blank,
                line = plural(family.size, "meeting")
            )
        }
    }
    people.forEach { p ->
        item(key = "person:$p") { ItemRow(displayName(p), { c.to.person(p) }, RowLead.Blank) }
    }
}

@Composable
internal fun NewActionField(c: MeetingCtx, folds: MeetingFolds) = TextField(
    folds.newAction,
    { folds.newAction = it },
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    singleLine = true,
    placeholder = "Add an action",
    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
    keyboardActions = KeyboardActions(onDone = {
        val t = folds.newAction.trim()
        if (t.isNotEmpty() && makeAction(c, t) != null) folds.newAction = ""
    })
)

@Composable
private fun AskField(c: MeetingCtx, all: List<Row>) {
    var q by rememberSaveable(c.m.id) { mutableStateOf("") }
    TextField(
        q,
        { q = it },
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        singleLine = true,
        placeholder = "Ask about this meeting",
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(onSend = {
            val t = q.trim()
            if (t.isNotEmpty() && c.hub.askCodex(meetingAskText(t, c.m, all), c.m.profile)) q = ""
        })
    )
}
