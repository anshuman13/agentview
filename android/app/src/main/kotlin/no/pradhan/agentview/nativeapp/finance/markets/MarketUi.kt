package no.pradhan.agentview.nativeapp.finance.markets

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import io.github.anshuman13.tilework.CurveChart
import io.github.anshuman13.tilework.CurveLine
import io.github.anshuman13.tilework.CurvePoint
import io.github.anshuman13.tilework.Group
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.chartColor
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.finance.tone
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// The VIX page's term structure: 9 days to 6 months, today and previous close, with the
// stress note.
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private val NUM = NumberFormat.getNumberInstance(Locale.forLanguageTag("nb-NO")).apply {
    minimumFractionDigits = 2
    maximumFractionDigits = 2
}
private fun num(n: Double): String = NUM.format(n)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private fun whenText(
    t: Long
) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

@Composable
fun VixTerm(market: MarketData) {
    val term = vixTerm(market.gauges, market.closes)
    Column {
        SectionHeader(
            "Term structure",
            action = term.at?.let { {
                Text("as of ${whenText(it)}", style = Type.caption, color = palette.fgMuted)
            }
            }
        )
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                if (term.stress) Text(STRESS_NOTE, style = Type.caption, color = palette.warn)
                CurveChart(
                    term.points.map { CurvePoint(it.label, listOf(it.last, it.prev)) },
                    listOf(CurveLine("Today", chartColor(0)), CurveLine("Prev close", palette.fgMuted)),
                    ::num,
                    "VIX term structure, today and previous close",
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    term.points.forEach { p ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(p.label, style = Type.caption, color = palette.fgMuted)
                            Text(p.last?.let(::num) ?: "-", style = Type.subheadline.merge(tnum), color = palette.fg)
                            Text(p.dayAbs?.let(::sign) ?: "", style = Type.caption.merge(tnum), color = tone(p.dayAbs))
                        }
                    }
                }
            }
        }
    }
}
