package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.codex.meetings.taskMenu
import no.pradhan.agentview.nativeapp.codex.overview.TodayRowText
import no.pradhan.agentview.nativeapp.codex.overview.todayTaskText
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.taskOrigin
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.DragSwipeRow
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SwipeLabel
import no.pradhan.agentview.nativeapp.ui.SwipeSide
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rowFill

// The Codex task row: check circle, meta line, swipes and the long-press menu.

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
fun priorityLabel(p: Int) = when (p) { PRIORITY_HIGH -> "High"
    2 -> "Medium"
    1 -> "Low"
    else -> "None" }

data class TaskMetaParts(val extra: String, val preview: String, val origin: String = "")

// Meeting titles by profile:id for the origin in task meta, provided by CodexScreen.
val LocalMeetingTitles = compositionLocalOf<(String) -> String?> { { null } }

// web taskMetaParts in codex/tasks/taskMeta.ts: Repeats, the checklist count, or High or Medium on an open row; and a
// note's first line as its preview, when it has no checklist, no people and is not a bare URL.
// origin: where an open task came from (taskOrigin), when titles is given.
fun taskMetaParts(row: Row, titles: ((String) -> String?)? = null): TaskMetaParts {
    val done = row.status == "done"
    val checks = checkItems(row.text)
    val first = if (isRepeat(row.text)) "" else firstLine(row.text)
    val extra = when {
        isRepeat(row.text) -> "Repeats"
        checks.isNotEmpty() -> "${checks.count { it.done }}/${checks.size}"
        !done && row.priority == PRIORITY_HIGH -> "High"
        !done && row.priority == 2 -> "Medium"
        else -> ""
    }
    val plainNote = row.status == "note" && checks.isEmpty() && row.people.isNullOrBlank() && !BARE_URL.matches(first)
    val preview = if (plainNote) first else ""
    val origin = if (titles != null && (row.status == "open" || row.status == "suggested")) {
        taskOrigin(
            row.meetingId?.ifEmpty { null }?.let { "${row.profile}:$it" },
            row.source,
            row.people,
            titles
        )
    } else {
        ""
    }
    return TaskMetaParts(extra, preview, origin)
}

private val BARE_URL = Regex("^https?://\\S+$")

// The meta line of a task: due text (red when late), then the origin (else repeat, checklist or priority),
// else a note's preview.
@Composable
fun taskMeta(
    row: Row,
    now: Long,
    inDay: Boolean,
    snip: AnnotatedString? = null
): androidx.compose.ui.text.AnnotatedString {
    val due = dueText(row, now, inDay)
    val at = row.at
    val (more, preview, origin) = taskMetaParts(row, LocalMeetingTitles.current)
    val extra = origin.ifEmpty { more }
    val closed = closedMeta(row)
    return buildAnnotatedString {
        if (closed != null) {
            append(closed.text)
            closed.url?.let { u ->
                append(
                    " · "
                )
                withLink(LinkAnnotation.Url(u, TextLinkStyles(SpanStyle(color = av.link)))) { append("Evidence") }
            }
            return@buildAnnotatedString
        }
        if (due != null) {
            withStyle(
                SpanStyle(color = if (at != null && at < now) av.err else av.fgMuted)
            ) { append(due) }
        }
        if (due != null && extra.isNotEmpty()) append(" · ")
        append(extra)
        if (snip != null) {
            if (due != null || extra.isNotEmpty()) append(" · ")
            append(snip)
        } else if (due == null && extra.isEmpty()) append(preview)
    }
}

// A swipe acts past SWIPE (web/src/hub/gestures/Swipe.tsx); a left swipe past SWIPE_DELETE of the row deletes
// instead of snoozing.
private val SWIPE = Tokens.sp20 * 2
private const val SWIPE_DELETE = 0.55f
fun deletesOnSwipe(dx: Float, width: Float) = -dx > width * SWIPE_DELETE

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

// Selection on a row: picking is on once any row is chosen, toggle chooses or drops this row. A long press toggles.
class RowPick(val picking: Boolean, val selected: Boolean, val toggle: () -> Unit)

// An open task (today: an Overview Today row, with its own meta and Overdue badge): tap opens it, the circle checks it
// off, a right swipe marks it done, a left swipe snoozes it, a long left swipe deletes it, a long press opens the menu,
// or with pick starts selecting.
@Composable
fun TaskRowView(
    row: Row,
    now: Long,
    actions: TaskActions,
    inDay: Boolean = false,
    pick: RowPick? = null,
    mark: String? = null,
    today: TodayRowText? = null,
    stacked: Boolean = false,
    onOpen: () -> Unit
) {
    val isDone = row.status == "done" || row.status == "dismissed"
    val picking = pick?.picking == true
    val swipeable = row.status == "open" && !picking
    // mark: a search query whose plain words are bold in the title, or in a snippet in the meta when the title has
    // none.
    val plain = if (mark.isNullOrBlank()) "" else searchPlain(mark)
    val snip = if (mark.isNullOrBlank()) null else searchSnip(row, mark).ifEmpty { null }?.let { bolded(it, plain) }
    val ring = if (isDone) null else if (row.profile == WORK) av.work else av.personal
    val titles = LocalMeetingTitles.current
    val day = today?.let { todayTaskText(row, it.late, it.risk, taskMetaParts(row, titles), now) }
    val meta: CharSequence? = if (day == null) {
        taskMeta(row, now, inDay, snip)
    } else {
        day.due?.let { buildAnnotatedString { withStyle(SpanStyle(color = av.err)) { append(it) } } } ?: day.meta
    }
    // On a board column the badge goes under the title so the title keeps the column width.
    val badge: (@Composable () -> Unit)? = if (day?.badge != null) {
        (
            {
                Badge(
                    day.badge,
                    BadgeTone.Failed
                )
            }
            )
    } else if (row.status == "suggested") ({ Badge("To review", BadgeTone.Waiting) }) else null
    val body = @Composable {
        Box(Modifier.background(rowFill())) {
            ListRow(
                title = shownTitle(row).let { if (plain.isBlank()) it else bolded(it, plain) },
                meta = meta,
                leading = if (row.status == "note") {
                    null
                } else if (picking) {
                    {
                        CheckCircle(
                            pick!!.selected,
                            checkLabel(row, isDone, true, pick.selected),
                            ring
                        ) { pick.toggle() }
                    }
                } else {
                    {
                        CheckCircle(
                            isDone,
                            checkLabel(row, isDone, false, false),
                            ring
                        ) {
                            if (row.status == "dismissed") {
                                actions.restore(
                                    row
                                )
                            } else if (isDone) actions.reopen(row) else actions.done(row)
                        }
                    }
                },
                state = if (stacked || badge == null) null else ({ badge() }),
                stateSlot = !stacked,
                below = if (stacked && badge != null) ({ badge() }) else null,
                belowGap = Tokens.sp2,
                menu = { dismiss -> TaskMenu(row, today?.late ?: isLateRow(row, now), dismiss, actions, onOpen) },
                strike = isDone,
                selected = pick?.selected == true,
                onClick = if (picking) pick!!.toggle else onOpen,
                onLongClick = pick?.toggle,
            )
        }
    }
    TaskSwipe(row, now, actions, swipeable, body)
}

// A right swipe marks the task done, a left swipe snoozes it to the next 09:00, a long left swipe deletes it.
@Composable
fun TaskSwipe(row: Row, now: Long, actions: TaskActions, enabled: Boolean, body: @Composable () -> Unit) {
    if (!enabled) {
        body()
        return
    }
    val haptic = LocalHapticFeedback.current
    val current by rememberUpdatedState(row)
    var width by remember { mutableFloatStateOf(1f) }
    val swipeAt = with(LocalDensity.current) { SWIPE.toPx() }
    val later = nextNine(now, row.profile)
    DragSwipeRow(
        onRelease = { dx ->
            when {
                dx >= swipeAt -> {
                    haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                    actions.done(current)
                }
                dx <= -swipeAt -> if (deletesOnSwipe(
                        dx,
                        width
                    )
                ) {
                    actions.delete(current)
                } else {
                    actions.snooze(current, nextNine(now, current.profile))
                }
            }
        },
        modifier = Modifier.onSizeChanged { width = it.width.toFloat() },
        background = { side, dx ->
            when {
                side == SwipeSide.Start -> SwipeLabel(av.okContainer, "check", "Done", av.onOkContainer, start = true)
                side == SwipeSide.End && deletesOnSwipe(dx, width) -> SwipeLabel(
                    av.errContainer,
                    "trash",
                    "Delete",
                    av.onErrContainer
                )
                side == SwipeSide.End -> SwipeLabel(
                    av.warnContainer,
                    "calendar",
                    whenText(later, now),
                    av.onWarnContainer
                )
                else -> SwipeLabel(rowFill())
            }
        },
        content = body,
    )
}

@Composable
fun ColumnScope.TaskMenu(row: Row, late: Boolean, dismiss: () -> Unit, actions: TaskActions, onOpen: () -> Unit) {
    val other = if (row.profile == WORK) PERSONAL else WORK
    for (k in taskMenu(row.status ?: "", late)) when (k) {
        "open" -> MenuItem("Open", "arrow-right", {
            dismiss()
            onOpen()
        })
        "moveToday" -> MenuItem("Move to today", "arrow-up", {
            dismiss()
            actions.moveToToday(listOf(row))
        })
        "snooze" -> MenuItem("Snooze", "clock", {
            dismiss()
            actions.snoozeLater(row)
        })
        "tomorrow" -> MenuItem("Tomorrow", "calendar", {
            dismiss()
            actions.tomorrow(row)
        })
        "notDone" -> MenuItem("Not done", "discard", {
            dismiss()
            actions.reopen(row)
        })
        "restore" -> MenuItem("Restore", "discard", {
            dismiss()
            actions.restore(row)
        })
        "move" -> MenuItem("Move to ${profileLabel(other)}", "arrow-swap", {
            dismiss()
            actions.move(row, other)
        })
        "delete" -> MenuItem("Delete", "trash", {
            dismiss()
            actions.delete(row)
        }, danger = true)
    }
}

// A row's due day is before today (web isLateRow).
fun isLateRow(row: Row, now: Long) = row.at?.let { daysFrom(it, now) < 0 } == true

// The bar over a task selection: the count, done, tomorrow, snooze and delete on all chosen rows, the row menu when one
// is chosen, and an X that exits.
@Composable
fun SelectionBar(
    count: Int,
    bulk: (BulkKind) -> Unit,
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
        IconBtn("calendar", "Tomorrow", { bulk(BulkKind.Tomorrow) }, enabled = on)
        IconBtn("clock", "Snooze", { bulk(BulkKind.Snooze) }, enabled = on)
        IconBtn("trash", "Delete", { bulk(BulkKind.Delete) }, enabled = on, tint = av.err)
        if (menu != null) MoreButton(content = menu)
    }
}
