package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.search.checkLabel
import no.pradhan.agentview.nativeapp.codex.search.matchHits
import no.pradhan.agentview.nativeapp.codex.search.searchPlain
import no.pradhan.agentview.nativeapp.codex.search.searchSnip
import no.pradhan.agentview.nativeapp.codex.sheets.toConfirm
import no.pradhan.agentview.nativeapp.codex.tasks.End
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.isLive
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.taskEnd
import no.pradhan.agentview.nativeapp.codex.tasks.taskLate
import no.pradhan.agentview.nativeapp.codex.tasks.taskLine
import no.pradhan.agentview.nativeapp.codex.tasks.taskOrigin
import no.pradhan.agentview.nativeapp.codex.tasks.taskRing
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.doneSwipe
import no.pradhan.agentview.nativeapp.ui.laterSwipe
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.wordMarks

// The task row: check circle, meta line, swipes and the long-press menu.

@Composable
fun CheckCircle(done: Boolean, label: String, ring: Color? = null, onClick: () -> Unit) {
    val haptic = LocalHapticFeedback.current
    Box(Modifier.size(Tokens.leadWidth), contentAlignment = Alignment.Center) {
        Box(
            Modifier.requiredSize(
                Tokens.touch
            ).clip(
                CircleShape
            ).toggleable(
                done,
                role = Role.Checkbox
            ) {
                haptic.performHapticFeedback(
                    HapticFeedbackType.Confirm
                )
                onClick()
            }.semantics { contentDescription = label },
            contentAlignment = Alignment.Center
        ) {
            Box(
                Modifier.size(
                    Tokens.sizeRow
                ).clip(
                    CircleShape
                ).then(
                    if (done) {
                        Modifier.background(
                            av.okContainer
                        )
                    } else {
                        Modifier.border(Tokens.stroke, ring ?: av.fgFaint, CircleShape)
                    }
                ),
                contentAlignment = Alignment.Center
            ) {
                if (done) AvIcon("check", null, Tokens.size2xs, tint = av.onOkContainer)
            }
        }
    }
}

fun profileLabel(p: String) = if (p == WORK) "Work" else "Personal"

// The account in a row's muted line, where rows of both show: Work is the usual one and is not named.
fun rowProfile(p: String): String? = profileLabel(p).takeIf { p != WORK }

data class TaskMetaParts(val extra: String, val preview: String, val origin: String = "")

// Meeting titles by profile:id for the origin in task meta, provided by CodexScreen.
val LocalMeetingTitles = compositionLocalOf<(String) -> String?> { { null } }

// What stands under a task on any page.
@Composable
fun taskUnder(row: Row, end: End, now: Long, store: CodexStore): String {
    // Made here, and the hub does not have it.
    if (row.dirty && row.version == 0L) {
        val away by store.state.select { it.error != null }
        if (away) return "Only on this device so far"
    }
    return taskLine(row, end, now, LocalMeetingTitles.current)
}

// Repeats or the checklist count; and a
// note's first line as its preview, when it has no checklist, no people and is not a bare URL.
// origin: where an open task came from (taskOrigin), when titles is given.
fun taskMetaParts(row: Row, titles: ((String) -> String?)? = null): TaskMetaParts {
    val checks = checkItems(row.text)
    val first = if (isRepeat(row.text)) "" else firstLine(row.text)
    val extra = when {
        isRepeat(row.text) -> "Repeats"
        checks.isNotEmpty() -> "${checks.count { it.done }}/${checks.size}"
        else -> ""
    }
    val plainNote = row.status == "note" && checks.isEmpty() && row.people.isNullOrBlank() && !BARE_URL.matches(first)
    val preview = if (plainNote) first else ""
    val origin = if (titles != null && (row.status == "open" || row.status == "suggested")) {
        taskOrigin(
            row.meetingId?.ifEmpty { null }?.let { "${row.profile}:$it" },
            row.source,
            row.people,
            row.title.orEmpty(),
            titles
        )
    } else {
        ""
    }
    return TaskMetaParts(extra, preview, origin)
}

private val BARE_URL = Regex("^https?://\\S+$")

// The text with every query match (matchHits) in bold.
fun bolded(text: String, query: String): AnnotatedString {
    val hits = matchHits(text, query).toSet()
    if (hits.isEmpty()) return AnnotatedString(text)
    return buildAnnotatedString {
        text.forEachIndexed { i, c ->
            if (i in hits) {
                withStyle(
                    SpanStyle(fontWeight = FontWeight.Bold)
                ) { append(c) }
            } else {
                append(c)
            }
        }
    }
}

// Selection on a row: picking is on once any row is chosen, toggle chooses or drops this row.
class RowPick(val picking: Boolean, val selected: Boolean, val toggle: () -> Unit)

// One task on any page: its ring, its title without the estimate, one thing about it and what end says. A swipe
// right is Done and left Later, and a long press has the rest. mark is a search whose words stand out,
// lined the row of a page that is a list of tasks.
@Composable
fun TaskRowView(
    row: Row,
    now: Long,
    actions: TaskActions,
    end: End = End.Day,
    pick: RowPick? = null,
    mark: String = "",
    lined: Boolean = false,
    onOpen: () -> Unit
) {
    val picking = pick?.takeIf { it.picking }
    val act = isLive(row) && picking == null
    val current by rememberUpdatedState(row)
    val haptic = LocalHapticFeedback.current
    val ring = {
        haptic.performHapticFeedback(HapticFeedbackType.Confirm)
        if (picking != null) picking.toggle() else ringTapped(current, actions)
    }
    val menu: @Composable ColumnScope.(() -> Unit) -> Unit = { dismiss ->
        TaskMenu(row, isLateRow(row, now), dismiss, actions, pick?.toggle)
    }
    ItemRow(
        rowTitle(row, mark),
        picking?.toggle ?: onOpen,
        rowLead(row, picking),
        line = rowLine(row, end, now, mark, actions.store),
        time = endText(row, end, now),
        onRing = ring.takeIf { row.status != "note" },
        ringLabel = checkLabel(row, isClosed(row), picking != null, picking?.selected == true),
        selected = picking?.selected == true,
        lined = lined,
        start = if (act) doneSwipe { actions.done(current) } else null,
        end = if (act) laterSwipe { actions.later(current, nextNine(now, current.profile)) } else null,
        menu = menu.takeIf { picking == null }
    )
}

private fun ringTapped(row: Row, actions: TaskActions) = when (row.status) {
    "dismissed" -> actions.restore(row)
    "done" -> actions.reopen(row)
    else -> actions.done(row)
}

// While rows are picked the ring says which are.
private fun rowLead(row: Row, picking: RowPick?) = when {
    row.status == "note" -> RowLead.Blank
    picking != null -> RowLead.Ring(if (picking.selected) RingState.Done else RingState.Task)
    else -> RowLead.Ring(taskRing(row))
}

// mark is a search query: its plain words are bold in the title, or in a snippet on the line when the title has none.
@Composable
private fun rowTitle(row: Row, mark: String): AnnotatedString {
    val title = bolded(taskTitle(row), if (mark.isBlank()) "" else searchPlain(mark))
    if (!isClosed(row)) return title
    return buildAnnotatedString {
        withStyle(SpanStyle(color = av.fgMuted)) { append(title) }
    }
}

@Composable
private fun rowLine(row: Row, end: End, now: Long, mark: String, store: CodexStore): CharSequence {
    val snip = if (mark.isBlank()) "" else searchSnip(row, mark)
    if (snip.isNotEmpty()) return bolded(snip, searchPlain(mark))
    return taskUnder(row, end, now, store)
}

// The end of a task's row, red when it says how late the task is.
@Composable
fun endText(row: Row, end: End, now: Long): CharSequence? {
    val text = taskEnd(row, end, now) ?: return null
    return if (taskLate(row, now) == null) text else AnnotatedString(text, SpanStyle(color = av.err))
}

// The long press of a task. Its row opens it and its ring is Done, so neither is here.
@Composable
fun ColumnScope.TaskMenu(
    row: Row,
    late: Boolean,
    dismiss: () -> Unit,
    actions: TaskActions,
    onSelect: (() -> Unit)? = null
) {
    val other = if (row.profile == WORK) PERSONAL else WORK
    val entries = ownerEntries(row, actions) +
        whenEntries(row, late, actions) + listOfNotNull(
            onSelect?.let { MenuEntry("Select", "checklist", run = it) },
            MenuEntry("Make it ${profileLabel(other).lowercase()}", "arrow-swap") { actions.move(row, other) },
            MenuEntry("Delete", "trash", danger = true) { actions.delete(row) }
        )
    MenuEntries(entries, dismiss)
}

// Whether a task from a person or from a source is yours.
private fun ownerEntries(row: Row, actions: TaskActions): List<MenuEntry> {
    val asked = toConfirm(row)
    return listOfNotNull(
        if (asked) MenuEntry("Mine", "check") { actions.accept(row) } else null,
        MenuEntry("Not mine", "circle-slash") { actions.dismiss(row, NOT_MINE) }.takeIf { asked || isAsk(row) }
    )
}

// What changes when a task is up. Any other day is in Move on its page.
private fun whenEntries(row: Row, late: Boolean, actions: TaskActions): List<MenuEntry> = when {
    isLive(row) -> listOfNotNull(
        MenuEntry("Move to today", "arrow-up") { actions.moveToToday(listOf(row)) }.takeIf { late },
        MenuEntry("Move to tomorrow", "calendar") { actions.later(row, nextNine(System.currentTimeMillis())) }
    )
    row.status == "done" -> listOf(MenuEntry("Not done", "discard") { actions.reopen(row) })
    row.status == "dismissed" -> listOf(MenuEntry("Restore", "discard") { actions.restore(row) })
    else -> emptyList()
}

// A row's due day is before today (web isLateRow).
fun isLateRow(row: Row, now: Long) = row.at?.let { daysFrom(it, now) < 0 } == true

// Under a field that was typed in while another device changed the same text: both texts with their difference marked
// and the choice, and after it Undo.
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ChangedElsewhere(field: TwoTexts, modifier: Modifier = Modifier) {
    if (!field.clash) {
        val mine = field.keptMine ?: return
        Row(modifier, Arrangement.spacedBy(Tokens.sp8), Alignment.CenterVertically) {
            Text(if (mine) "Kept this text" else "Kept the other text", style = Type.label, color = av.fgMuted)
            Button("Undo", field::undo, size = ButtonSize.Sm)
        }
        return
    }
    val (inMine, inOther) = remember(field.typed, field.other) { wordMarks(field.typed, field.other) }
    Column(modifier, Arrangement.spacedBy(Tokens.sp8)) {
        Text("This text was changed in two places.", style = Type.label, color = av.fgMuted)
        OneOfTwo("Here, now", field.typed, inMine)
        OneOfTwo(field.otherFrom(System.currentTimeMillis()), field.other, inOther)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            field.keepBoth?.let { Button("Keep both", it, variant = ButtonVariant.Filled, size = ButtonSize.Sm) }
            Button("Keep the other", { field.settle(mine = false) }, size = ButtonSize.Sm)
            Button("Keep this one", { field.settle(mine = true) }, size = ButtonSize.Sm)
        }
    }
}

@Composable
private fun OneOfTwo(head: String, text: String, marks: List<IntRange>) {
    val shape = RoundedCornerShape(Tokens.sp12)
    Column(Modifier.fillMaxWidth().border(1.dp, av.border, shape).padding(Tokens.sp12)) {
        Text(head, style = Type.label, color = av.fgMuted)
        if (text.isBlank()) {
            Text("No text", style = Type.callout, color = av.fgMuted)
        } else {
            val mark = SpanStyle(background = av.accentSoft)
            Text(
                AnnotatedString(text, marks.map { AnnotatedString.Range(mark, it.first, it.last + 1) }),
                style = Type.callout,
                color = av.fg
            )
        }
    }
}

@Composable
fun SelectionBar(
    count: Int,
    bulk: (BulkKind) -> Unit,
    onMove: () -> Unit,
    exit: () -> Unit,
    modifier: Modifier = Modifier,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null
) {
    val on = count > 0
    Row(
        modifier.fillMaxWidth().background(av.groupCard).padding(horizontal = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconBtn("close", "Exit selection", exit)
        Text("$count selected", Modifier.weight(1f), color = av.fg, style = Type.callout)
        IconBtn("check", "Done", { bulk(BulkKind.Done) }, enabled = on)
        IconBtn("calendar", "Move", onMove, enabled = on)
        IconBtn("trash", "Delete", { bulk(BulkKind.Delete) }, enabled = on, tint = av.err)
        if (menu != null) MoreButton(content = menu)
    }
}
