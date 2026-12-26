package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayOfMonth
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

internal fun localDay(t: Long): LocalDate = Instant.ofEpochMilli(t).atZone(codexZone).toLocalDate()

fun monthCells(month: YearMonth): List<LocalDate?> = List(month.atDay(1).dayOfWeek.value - 1) {
    null
} + (1..month.lengthOfMonth()).map { month.atDay(it) }

private val DAY_NAME = DateTimeFormatter.ofPattern("EEE d MMM yyyy", Locale.ENGLISH)

// One month to pick a day from. Without past, the days before today and their months cannot be picked.
@Composable
internal fun MonthDays(
    month: YearMonth,
    onMonth: (YearMonth) -> Unit,
    day: LocalDate?,
    today: LocalDate,
    past: Boolean = true,
    onDay: (LocalDate) -> Unit
) = Column {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val pattern = if (month.year == today.year) "MMMM" else "MMMM yyyy"
        Text(
            month.format(DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH)),
            Modifier.weight(1f).padding(start = Tokens.sp4),
            style = Type.headline,
            color = palette.fg
        )
        val earlier = past || month > YearMonth.from(today)
        IconBtn("chevron-left", "Previous month", { onMonth(month.minusMonths(1)) }, enabled = earlier)
        IconBtn("chevron-right", "Next month", { onMonth(month.plusMonths(1)) })
    }
    Row(Modifier.fillMaxWidth()) {
        listOf("M", "T", "W", "T", "F", "S", "S").forEach {
            Text(it, Modifier.weight(1f), style = Type.caption, color = palette.fgMuted, textAlign = TextAlign.Center)
        }
    }
    monthCells(month).chunked(DAYS_PER_WEEK).forEach { week ->
        Row(Modifier.fillMaxWidth()) {
            (week + List(DAYS_PER_WEEK - week.size) { null }).forEach { d ->
                Box(Modifier.weight(1f).height(Tokens.touch), contentAlignment = Alignment.Center) {
                    if (d != null) DayCell(d, d == day, today, past || d >= today) { onDay(d) }
                }
            }
        }
    }
}

@Composable
private fun DayCell(day: LocalDate, on: Boolean, today: LocalDate, enabled: Boolean, onClick: () -> Unit) = Box(
    Modifier.size(Tokens.touch).clip(CircleShape).background(if (on) palette.primary else Color.Transparent)
        .clickable(enabled = enabled, onClick = onClick).semantics {
            contentDescription = day.format(DAY_NAME)
            selected = on
        },
    contentAlignment = Alignment.Center
) {
    Text(
        "${day.dayOfMonth}",
        style = if (day == today) Type.headline else Type.body,
        color = when {
            on -> palette.onPrimary
            day < today -> palette.fgFaint
            else -> palette.fg
        }
    )
}
