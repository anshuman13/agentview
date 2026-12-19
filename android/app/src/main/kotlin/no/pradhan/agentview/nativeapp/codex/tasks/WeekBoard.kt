package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayOfMonth
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.TodayRowText
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private const val COLUMN_STEPS = 7
private val COLUMN = Tokens.sp20 * COLUMN_STEPS

// Today and the next 6 days side by side: each column shows the day's meetings, then its open tasks (overdue first in
// Today). A long press on a task starts selection, which shows the list.
@Composable
internal fun WeekBoard(
    board: BoardRows,
    now: Long,
    actions: TaskActions,
    pick: (Row) -> RowPick?,
    onOpen: (Row) -> Unit,
    onMeeting: (Row) -> Unit,
    onRest: (String) -> Unit
) {
    val state = rememberLazyListState()
    Column(Modifier.fillMaxWidth()) {
        LazyRow(Modifier.fillMaxWidth(), state = state, flingBehavior = rememberSnapFlingBehavior(state)) {
            itemsIndexed(board.days, key = { _, d -> d.cell.day }) { i, d ->
                Column(Modifier.width(COLUMN)) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
                    ) {
                        Text(
                            stripWeekday(d.cell, i),
                            style = Type.label,
                            color = if (i == 0) av.accentText else av.fgMuted,
                            maxLines = 1
                        )
                        Text("${dayOfMonth(d.cell.day)}", style = Type.headline, color = av.fg)
                        Spacer(Modifier.weight(1f))
                        CellCounts(d.cell)
                    }
                    if (d.meetings.isNotEmpty()) {
                        Group {
                            d.meetings.forEachIndexed { j, m ->
                                if (j > 0) Hairline()
                                ListRow(
                                    meetingTitle(m),
                                    m.startsAt?.let { clock(it) },
                                    leading = { AvIcon("calendar", null, Tokens.icon, tint = av.cMeeting) },
                                    oneLine = true,
                                    muted = true,
                                    onClick = { onMeeting(m) }
                                )
                            }
                        }
                    }
                    if (d.tasks.isNotEmpty()) {
                        Group {
                            d.tasks.forEachIndexed { j, r ->
                                if (j > 0) Hairline()
                                val late = taskDay(r.at, now) == "overdue"
                                TaskRowView(
                                    r,
                                    now,
                                    actions,
                                    inDay = !late,
                                    pick = pick(r),
                                    today = if (late) TodayRowText(true, null) else null,
                                    stacked = true,
                                    onOpen = { onOpen(r) }
                                )
                            }
                        }
                    }
                    if (d.tasks.isEmpty() && d.meetings.isEmpty()) {
                        Text(
                            "Nothing planned",
                            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                            style = Type.footnote,
                            color = av.fgMuted
                        )
                    }
                }
            }
        }
        if (board.later > 0 || board.nodate > 0) {
            Row(
                Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (board.later > 0) {
                    Text(
                        "${board.later} later",
                        Modifier.clickable { onRest("later") },
                        style = Type.footnote,
                        color = av.fgMuted
                    )
                }
                if (board.later > 0 && board.nodate > 0) Text(" · ", style = Type.footnote, color = av.fgMuted)
                if (board.nodate > 0) {
                    Text(
                        "${board.nodate} without a date",
                        Modifier.clickable { onRest("nodate") },
                        style = Type.footnote,
                        color = av.fgMuted
                    )
                }
            }
        }
    }
}
