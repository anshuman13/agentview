package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayOfMonth
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The next 7 days on Tasks, each with its open task and meeting counts; in selection mode a hint replaces the counts.
@Composable
internal fun WeekStrip(cells: List<WeekCell>, picking: Int?, onTap: (Int) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.sp4, vertical = Tokens.sp2)) {
        Row(Modifier.fillMaxWidth()) {
            cells.forEachIndexed { i, c ->
                Column(
                    Modifier.weight(
                        1f
                    ).clip(RoundedCornerShape(Tokens.radiusLg)).clickable { onTap(i) }.padding(vertical = Tokens.sp2),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        stripWeekday(c, i),
                        style = Type.caption,
                        color = if (i == 0) av.accentText else av.fgMuted,
                        maxLines = 1
                    )
                    Text("${dayOfMonth(c.day)}", style = Type.body, color = av.fg)
                    if (picking == null) CellCounts(c)
                }
            }
        }
        if (picking != null) {
            Text(
                stripHint(picking),
                Modifier.fillMaxWidth().padding(top = Tokens.sp2),
                style = Type.caption,
                color = av.accentText,
                textAlign = TextAlign.Center
            )
        }
    }
}

// A day's open task and meeting counts, a blank line when it has neither.
@Composable
internal fun CellCounts(c: WeekCell) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (c.tasks > 0) {
            AvIcon(
                "check",
                null,
                Tokens.sp6,
                tint = av.fgMuted
            )
            Text("${c.tasks}", style = Type.caption, color = av.fgMuted)
        }
        if (c.tasks > 0 && c.meetings > 0) Text("·", style = Type.caption, color = av.fgMuted)
        if (c.meetings > 0) {
            AvIcon(
                "calendar",
                null,
                Tokens.sp6,
                tint = av.cMeeting
            )
            Text("${c.meetings}", style = Type.caption, color = av.fgMuted)
        }
        if (c.tasks == 0 && c.meetings == 0) Text(" ", style = Type.caption)
    }
}
