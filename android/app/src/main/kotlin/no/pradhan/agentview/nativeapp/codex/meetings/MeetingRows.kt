package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.stateLine

// The rows of the Meetings pages.

// The meeting that is on or comes next. A tap opens it, Prepare starts a chat that gets you ready, Join opens its call
// on the day of the meeting.
@Composable
internal fun NextMeeting(m: Row, now: Long, wait: String?, onPrepare: () -> Unit, onOpen: () -> Unit) {
    val uri = LocalUriHandler.current
    val link = joinLink(m).takeIf { daysFrom(m.startsAt ?: now, now) <= 0 }
    Box(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)) {
        Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).clickable(onClick = onOpen)) {
            Column {
                Text(meetingTitle(m), style = Type.headline, color = av.fg)
                Text(aheadLine(m, now), style = Type.meta, color = av.fgMuted)
            }
            if (wait != null) Text(wait, style = Type.body, color = av.fg)
            CompositionLocalProvider(LocalSheetPadded provides true) {
                ButtonRow {
                    Button("Prepare", onPrepare, Modifier.weight(1f))
                    if (link != null) {
                        Button("Join", { uri.openUri(link) }, Modifier.weight(1f), ButtonVariant.Filled)
                    }
                }
            }
        }
    }
}

// A meeting with its time at the left and one thing about it. A long press has its notes and its calendar page.
@Composable
internal fun MeetingRow(m: Row, line: String?, onNotes: (Row) -> Unit, onOpen: () -> Unit) {
    ItemRow(
        meetingTitle(m),
        onOpen,
        RowLead.Time(if (allDay(m)) "" else m.startsAt?.let(::clock).orEmpty()),
        line = line,
        menu = { close -> HeldMenu(m, onNotes, close) }
    )
}

@Composable
private fun HeldMenu(m: Row, onNotes: (Row) -> Unit, onClose: () -> Unit) {
    val uri = LocalUriHandler.current
    val calendar = if (m.id.startsWith("cal:")) safeHref(m.str("calendar_url")) else null
    MenuItem("Notes", "edit", {
        onClose()
        onNotes(m)
    })
    if (calendar != null) {
        MenuItem("Open calendar", "calendar", {
            onClose()
            uri.openUri(calendar)
        })
    }
}

// A meeting of a list by month, with its day at the left; the month's heading has the year.
@Composable
internal fun HeldRow(m: Row, title: String, onNotes: (Row) -> Unit, onOpen: () -> Unit) = ItemRow(
    title,
    onOpen,
    RowLead.Time(m.startsAt?.let(::dayLabel).orEmpty()),
    lined = true,
    menu = { close -> HeldMenu(m, onNotes, close) }
)

// A meeting that was found, with why under it and its day at the right.
@Composable
internal fun TwoLines(
    m: Row,
    title: String,
    line: CharSequence,
    now: Long,
    onNotes: (Row) -> Unit,
    onOpen: () -> Unit
) = ItemRow(
    title,
    onOpen,
    RowLead.None,
    line = line,
    time = m.startsAt?.let { shortDay(it, now) },
    lined = true,
    menu = { close -> HeldMenu(m, onNotes, close) }
)

// The routine meetings of one day as one row that opens in place.
@Composable
internal fun RoutineRow(rows: List<Row>, row: @Composable (Row) -> Unit) {
    var open by rememberSaveable(rows[0].key) { mutableStateOf(false) }
    val titles = rows.map(::meetingTitle).distinct().joinToString(", ")
    Column {
        ItemRow(
            foldLabel(rows.size),
            { open = !open },
            RowLead.Time(rows.mapNotNull { it.startsAt }.minOrNull()?.let(::clock).orEmpty()),
            line = titles
        )
        if (open) rows.forEach { row(it) }
    }
}

// A question a meeting left open. A tap opens the meeting, a swipe right resolves it.
@Composable
internal fun QuestionRow(
    q: Question,
    now: Long,
    onOpen: (Row) -> Unit,
    lead: RowLead = RowLead.Blank,
    onResolve: (Question) -> Unit
) {
    val resolve = RowSwipe("Resolve", "check") { onResolve(q) }
    ItemRow(
        q.text,
        { onOpen(q.meeting) },
        lead,
        line = "${meetingTitle(q.meeting)} · ${dayInLine(q.at, now)}",
        start = resolve,
        menu = { close ->
            MenuItem(resolve.label, resolve.icon, {
                close()
                resolve.run()
            })
        }
    )
}

// What you wait for from one person. A tap opens the person, a swipe right copies a nudge.
@Composable
internal fun NudgeRow(g: Waiting, onPerson: (String) -> Unit) {
    val copyText = rememberCopyText()
    val uri = LocalUriHandler.current
    val nudge = RowSwipe("Copy nudge", "copy") { copyText(nudgeText(g), "Nudge") }
    val what = g.rows.joinToString(", ") { it.title }
    ItemRow(
        g.name,
        { onPerson(g.name) },
        RowLead.None,
        line = if (g.rows.any { it.late }) stateLine("Late", av.err, what) else what,
        start = nudge,
        menu = { close ->
            MenuItem(nudge.label, nudge.icon, {
                close()
                nudge.run()
            })
            g.rows.forEach { r ->
                val href = safeHref(r.url)
                if (href != null) {
                    MenuItem("Open ${r.title}", "link-external", {
                        close()
                        uri.openUri(href)
                    })
                }
            }
        }
    )
}
