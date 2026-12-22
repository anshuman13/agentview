package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskMenu
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.snoozeLaterAt
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.sessions.rowAge
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.doneSwipe
import no.pradhan.agentview.nativeapp.ui.laterSwipe

// The rows of Home: the meeting's card, what needs you, and today.

// The meeting that is on or about to start. A tap opens it, Join its call.
@Composable
internal fun SoonMeeting(m: Row, now: Long, onOpen: () -> Unit) {
    val uri = LocalUriHandler.current
    val link = safeHref(m.str("calendar_url"))
    Box(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)) {
        Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).clickable(onClick = onOpen)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
            ) {
                Column(Modifier.weight(1f)) {
                    Text(meetingTitle(m), style = Type.body, color = av.fg)
                    Text(soonLine(m, now), style = Type.meta, color = av.fgMuted)
                }
                if (link != null) {
                    Button("Join", { uri.openUri(link) }, variant = ButtonVariant.Filled, size = ButtonSize.Sm)
                }
            }
        }
    }
}

// Later moves an open task to the next morning. A suggested one keeps no date, so it only stays away until then.
fun TaskActions.putOff(r: Row, now: Long) =
    if (r.status == "suggested") snoozeAsk(r, snoozeLaterAt(r.at, now, r.profile)) else snoozeLater(r)

@Composable
internal fun NeedRow(n: Need.Home, now: Long, actions: TaskActions, onOpen: () -> Unit) = when (n) {
    is Need.Chat -> NeedItem(n, now, onOpen)
    is Need.Ask -> {
        val r = n.row
        NeedItem(
            n,
            now,
            onOpen,
            TaskSwipes(doneSwipe { actions.done(r) }, laterSwipe { actions.putOff(r, now) }),
            onRing = { actions.done(r) }
        ) { close ->
            Choice("Done", "check", close) { actions.done(r) }
            Choice("Later", "calendar", close) { actions.putOff(r, now) }
            Choice("Not mine", "circle-slash", close) { actions.dismiss(r, NOT_MINE) }
            SourceChoice(r, close)
        }
    }
    is Need.Confirm -> {
        val r = n.row
        val add = RowSwipe("Add", "add") { actions.accept(r) }
        val drop = RowSwipe("Not mine", "circle-slash") { actions.dismiss(r, NOT_MINE) }
        NeedItem(n, now, onOpen, TaskSwipes(add, drop)) { close ->
            Choice(add.label, add.icon, close, add.run)
            Choice(drop.label, drop.icon, close, drop.run)
            SourceChoice(r, close)
        }
    }
}

private class TaskSwipes(val start: RowSwipe, val end: RowSwipe)

@Composable
private fun NeedItem(
    n: Need.Home,
    now: Long,
    onOpen: () -> Unit,
    swipes: TaskSwipes? = null,
    onRing: (() -> Unit)? = null,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null
) = ItemRow(
    needTitle(n),
    onOpen,
    RowLead.Ring(RingState.NeedsYou),
    line = needLine(n, LocalMeetingTitles.current),
    time = rowAge(n.at, now),
    onRing = onRing,
    start = swipes?.start,
    end = swipes?.end,
    menu = menu
)

@Composable
private fun Choice(label: String, icon: String, close: () -> Unit, run: () -> Unit) = MenuItem(label, icon, {
    close()
    run()
})

// The thread or mail a task came from.
@Composable
internal fun SourceChoice(r: Row, close: () -> Unit) {
    val uri = LocalUriHandler.current
    val href = safeHref(r.sourceUrl) ?: return
    Choice("Open in ${sourceLink(r).label}", "link-external", close) { uri.openUri(href) }
}

// A meeting or a task of today, with its clock time in front.
@Composable
internal fun TodayRow(d: DayRow, now: Long, all: Boolean, actions: TaskActions, onOpen: () -> Unit) {
    val r = d.row
    val lead = RowLead.Time(d.at?.let(::clock).orEmpty())
    val line = dayLine(d, now, all, LocalMeetingTitles.current)
    if (r.table == "meetings") {
        ItemRow(dayTitle(r), onOpen, lead, line = line)
    } else {
        ItemRow(
            dayTitle(r),
            onOpen,
            lead,
            line = line,
            start = doneSwipe { actions.done(r) },
            end = laterSwipe { actions.putOff(r, now) },
            menu = { close ->
                Choice("Done", "check", close) { actions.done(r) }
                TaskMenu(r, false, close, actions, onOpen)
            }
        )
    }
}
