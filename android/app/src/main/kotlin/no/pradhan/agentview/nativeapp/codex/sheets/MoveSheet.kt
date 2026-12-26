package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.tasks.Shift
import no.pradhan.agentview.nativeapp.codex.tasks.movedWords
import no.pradhan.agentview.nativeapp.codex.tasks.shiftsAt
import no.pradhan.agentview.nativeapp.codex.tasks.whenWords
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.time.LocalDate
import java.time.YearMonth

// Where a task moves to, for its page and for a selection. onPick gets when it is due and what the line after it says.
@Composable
internal fun MoveSheet(now: Long, onPick: (Long?, String) -> Unit, onDismiss: () -> Unit) {
    var dates by remember { mutableStateOf(false) }
    val pick = { at: Long?, said: String ->
        onDismiss()
        onPick(at, said)
    }
    if (dates) return DatesSheet(now, { pick(it, movedWords(it, now)) }, onDismiss)
    Sheet(onDismiss, "Move to", padded = false) {
        shiftsAt(now).forEach { shift ->
            if (shift == Shift.NoDate) ListRow("Pick a date and time", onClick = { dates = true })
            ListRow(shift.label, onClick = { pick(shift.at(now), shift.said(now)) })
        }
    }
}

private const val NO_TIME = "No time"
private val TIMES = listOf(null, "08:00", "10:00", "13:00", "15:00", "19:00")

// A day without a time is kept as 09:00, which no row shows.
private fun dueOn(day: LocalDate, time: String?) = atHour(day, time?.substringBefore(':')?.toInt() ?: MORNING)

@Composable
private fun DatesSheet(now: Long, onPick: (Long) -> Unit, onDismiss: () -> Unit) {
    val today = localDay(now)
    var month by remember { mutableStateOf(YearMonth.from(today)) }
    var day by remember { mutableStateOf<LocalDate?>(null) }
    var time by remember { mutableStateOf<String?>(null) }
    var times by remember { mutableStateOf(false) }
    if (times) {
        val back = { times = false }
        Sheet(onDismiss, "What time?", padded = false, onBack = back) {
            TIMES.forEach { t ->
                ChoiceRow(t ?: NO_TIME, checked = t == time) {
                    time = t
                    back()
                }
            }
        }
        return
    }
    Sheet(onDismiss, "Move to") {
        MonthDays(month, { month = it }, day, today, past = false) { day = it }
        Row(Modifier.fillMaxWidth().padding(vertical = Tokens.sp6), verticalAlignment = Alignment.CenterVertically) {
            Text(
                day?.let { whenWords(dueOn(it, null), now) } ?: "Choose a day",
                Modifier.weight(1f),
                style = Type.body,
                color = if (day == null) av.fgMuted else av.fg
            )
            Button(time ?: NO_TIME, { times = true }, size = ButtonSize.Sm)
        }
        ButtonRow {
            Button("Cancel", onDismiss, Modifier.weight(1f))
            Button(
                "Move",
                { day?.let { onPick(dueOn(it, time)) } },
                Modifier.weight(1f),
                ButtonVariant.Filled,
                enabled = day != null
            )
        }
    }
}
