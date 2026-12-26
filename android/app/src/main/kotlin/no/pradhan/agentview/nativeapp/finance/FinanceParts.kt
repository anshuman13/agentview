package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.MenuLabel
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.color
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.finance.markets.percent
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

private const val DOTS = "••••••"
private const val YEAR_CHARS = 4

// What Finance's tabs and pages share: how a number, a day and a price row look, and how a load that failed reads.
private val NB = Locale.forLanguageTag("nb-NO")
private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
private val DAY_AND_YEAR = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
internal val DIGITS = TextStyle(fontFeatureSettings = "tnum")

// An amount in NOK. Every amount on Finance is in NOK unless it names another currency.
internal fun kroner(n: Double): String = NumberFormat.getIntegerInstance(NB).format(Math.round(n))

// The same amount with its currency.
internal fun nokText(n: Double): String = "${kroner(n)} NOK"

// A change always carries its sign, because colour alone does not say which way it went.
internal fun signedKroner(n: Double): String {
    val whole = Math.round(n).toDouble()
    val sign = if (whole > 0) "+" else if (whole < 0) "-" else ""
    return sign + kroner(abs(whole))
}

// The colour of a gain or loss; none, or zero, is plain text.
@Composable
internal fun tone(n: Double?) = when { n == null || n == 0.0 -> palette.fg
    n > 0 -> palette.gain
    else -> palette.loss }

fun localDay(now: Long): String = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()

// "2 Dec", with the year when it is not this one.
internal fun dayText(day: String, today: String): String = runCatching {
    LocalDate.parse(day).format(if (day.take(YEAR_CHARS) == today.take(YEAR_CHARS)) DAY else DAY_AND_YEAR)
}.getOrDefault(day)

// The one large number of a tab, how it moved (by gives the colour) and what it leaves out.
@Composable
internal fun BigNumber(value: String, change: String?, by: Double?, note: String? = null) = Column(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
        .semantics(mergeDescendants = true) {}
) {
    Text(value, style = Type.display.merge(DIGITS), color = palette.fg)
    if (change != null) {
        Text(change, style = Type.subheadline.merge(DIGITS), color = statTone(by)?.color() ?: palette.fgMuted)
    }
    if (note != null) Text(note, style = Type.subheadline, color = palette.fgMuted)
}

@Composable
internal fun Amount(text: String?) =
    Text(text ?: "Not set", style = Type.body.merge(DIGITS), color = if (text == null) palette.fgMuted else palette.fg)

// Stands for a number that is hidden; TalkBack says so instead of reading the dots.
@Composable
internal fun Dots(style: TextStyle = Type.body) = Text(
    DOTS,
    Modifier.clearAndSetSemantics { contentDescription = "Hidden" },
    style = style,
    color = palette.fgMuted
)

// A tab's number and line while amounts are hidden, with the way to show them where the line will be.
@Composable
internal fun HiddenNumber(onShow: () -> Unit) = Column(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
) {
    Dots(Type.display)
    Box(Modifier.fillMaxWidth().height(Tokens.spark), contentAlignment = Alignment.Center) {
        Button("Show", onShow, variant = ButtonVariant.Filled)
    }
}

// A stock, fund or index: its name, one muted line and how it moved today. facts are in its menu.
@Composable
internal fun PriceRow(
    name: String,
    line: String,
    day: Double?,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)? = null,
    onClick: () -> Unit
) = ListRow(
    name,
    line,
    dense = true,
    fitState = true,
    menu = menu,
    state = day?.let { { DayChange(it) } },
    onClick = onClick
)

internal fun factsMenu(vararg facts: String?): (@Composable ColumnScope.(() -> Unit) -> Unit)? {
    val shown = facts.filterNotNull().filter { it.isNotEmpty() }
    if (shown.isEmpty()) return null
    return { shown.forEach { MenuLabel(it) } }
}

@Composable
private fun DayChange(day: Double) =
    Text(percent(day), style = Type.body.merge(DIGITS), color = statTone(day)?.color() ?: palette.fg)

// A page without its data: still loading, or what failed with one way on.
@Composable
internal fun Waiting(what: String, error: String, onRetry: () -> Unit) {
    if (error.isEmpty()) {
        Loading("Loading $what…")
    } else {
        ErrorState("Could not load $what", small = false, raw = error, onRetry = onRetry)
    }
}

// Over data that is there from an earlier load, when the last one failed.
@Composable
internal fun NotUpdated(onRetry: () -> Unit) = MoreRow("Not updated, try again", onRetry, start = Tokens.listPad)
