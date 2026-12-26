package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.style.TextDecoration
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.endText
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.nextNine
import no.pradhan.agentview.nativeapp.codex.tasks.End
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.isLive
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.thread.decisionsOf
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.laterSwipe

// What a meeting left: its summary, the actions and the decisions.

private const val ACTION_ROWS = 5
private const val TO_CONFIRM = "To confirm"

internal fun LazyListScope.summarySection(m: Row) {
    item(key = "summary") { GroupHeading("Summary") }
    item(key = "summary-text") {
        Markdown(m.str("summary").orEmpty(), Modifier.padding(horizontal = Tokens.listPad))
    }
}

// marked is the decision the meeting was opened at.
internal fun LazyListScope.decisionSection(m: Row, marked: Int?) {
    val said = decisionsOf(m)
    if (marked == null || marked !in said.indices) return bulletSection("Decisions", said)
    item(key = "group-Decisions") { GroupHeading("Decisions") }
    item(key = DECISIONS_KEY) {
        Column {
            said.forEachIndexed { i, text ->
                val fill = if (i == marked) Modifier.background(av.selected) else Modifier
                Markdown(bullet(text), Modifier.fillMaxWidth().then(fill).padding(horizontal = Tokens.listPad))
            }
        }
    }
}

private fun bullet(line: String) = "- ${line.trim().replace("\n", " ")}"

// Lines to read, as one list without rows to tap.
internal fun LazyListScope.bulletSection(title: String, lines: List<String>) {
    item(key = "group-$title") { GroupHeading(title) }
    item(key = "text-$title") {
        val text = lines.joinToString("\n", transform = ::bullet)
        Markdown(text, Modifier.padding(horizontal = Tokens.listPad))
    }
}

internal fun LazyListScope.linkSection(links: List<MeetingLink>) {
    itemGroup("Links", links.distinctBy { it.url to it.title }, { "link:${it.url}:${it.title}" }, true, {}) { l ->
        val uri = LocalUriHandler.current
        ItemRow(l.title, { uri.openUri(l.url) }, RowLead.Blank, line = l.domain)
    }
}

// The actions with their ring. A long press on the heading confirms or dismisses all that are not confirmed.
internal fun LazyListScope.actionSection(title: String, rows: List<Row>, c: MeetingCtx, folds: MeetingFolds) {
    val asked = rows.filter { it.status == "suggested" }
    val hold = listOf(
        RowSwipe("Confirm all ${asked.size}", "check") { c.actions.acceptAll(asked) },
        RowSwipe("Dismiss all ${asked.size}", "circle-slash") { c.actions.dismissAll(asked) }
    ).takeIf { asked.size > 1 && !c.hub.readOnly }.orEmpty()
    itemGroup(
        title,
        rows,
        { "action:${it.key}" },
        folds.isOpen(title),
        { folds.toggle(title) },
        limit = ACTION_ROWS,
        hold = hold
    ) { ActionRow(it, c) }
}

// What the ring of an action does.
private fun mainStep(r: Row, actions: TaskActions): RowSwipe? = when (r.status) {
    "open" -> RowSwipe("Done", "check") { actions.done(r) }
    "done" -> RowSwipe("Not done", "discard") { actions.reopen(r) }
    "suggested" -> RowSwipe("Add", "add") { actions.accept(r) }
    "unassigned" -> RowSwipe("Take it", "add") { actions.accept(r) }
    "dismissed" -> RowSwipe("Restore", "discard") { actions.restore(r) }
    else -> null
}

private fun sideStep(r: Row, c: MeetingCtx): RowSwipe? = when (r.status) {
    "open" -> laterSwipe { c.actions.later(r, nextNine(c.now, r.profile)) }
    "suggested", UNASSIGNED -> RowSwipe("Not mine", "circle-slash") { c.actions.dismiss(r, NOT_MINE) }
    else -> null
}

private fun actionRing(r: Row) = when {
    isClosed(r) -> RingState.Done
    r.status == "suggested" -> RingState.NeedsYou
    else -> RingState.Task
}

private fun actionLine(r: Row): String {
    val who = r.str("assignee")?.ifBlank { null }?.let { firstName(displayName(it)) }
    return when {
        isDropped(r) -> DROPPED_META
        r.status == "suggested" -> listOfNotNull(TO_CONFIRM, who).joinToString(" · ")
        else -> who.orEmpty()
    }
}

@Composable
private fun actionTitle(r: Row): AnnotatedString {
    val style = if (isClosed(r)) SpanStyle(av.fgMuted, textDecoration = TextDecoration.LineThrough) else SpanStyle()
    return AnnotatedString(taskTitle(r), style)
}

@Composable
internal fun ActionRow(r: Row, c: MeetingCtx) {
    val act = !c.hub.readOnly
    val main = mainStep(r, c.actions)?.takeIf { act }
    ItemRow(
        actionTitle(r),
        { c.to.task(r) },
        RowLead.Ring(actionRing(r)),
        line = actionLine(r),
        time = if (isLive(r)) endText(r, End.Day, c.now) else null,
        onRing = main?.run,
        ringLabel = main?.label.orEmpty(),
        start = main.takeIf { r.status == "open" || r.status == "suggested" },
        end = sideStep(r, c)?.takeIf { act },
        menu = { close -> ActionMenu(r, c, close) }
    )
}
