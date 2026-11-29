package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// Market section (web/src/finance/Market.tsx): VIX term structure with the stress note, SPY and QQQ moves, as-of time and the market sync error.
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private val NUM = NumberFormat.getNumberInstance(Locale.forLanguageTag("nb-NO")).apply { minimumFractionDigits = 2; maximumFractionDigits = 2 }
private fun num(n: Double): String = NUM.format(n)
private fun sign(n: Double) = "${if (n > 0) "+" else ""}${num(n)}"
private fun whenText(t: Long) = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg; n > 0 -> av.gain; else -> av.loss }

@Composable
private fun ErrorLine(text: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
        AvIcon("error", null, Tokens.iconSm, tint = av.err)
        Text(text, style = Type.caption, color = av.err)
    }
}

@Composable
fun MarketSection(market: MarketData?, error: String) {
    if (market == null) {
        if (error.isEmpty()) return
        Column { SectionHeader("Market"); ErrorLine("Could not load market data: $error") }
        return
    }
    val term = vixTerm(market.gauges, market.closes)
    val asOf = (listOf(term.at) + INDEX_SYMBOLS.map { market.quotes[it]?.at?.takeIf { t -> t > 0 } }).filterNotNull().maxOrNull()
    val err = market.sync.lastError
    Column {
        SectionHeader("Market", action = asOf?.let { { Text("as of ${whenText(it)}", style = Type.caption, color = av.fgMuted) } })
        if (err != null) {
            val hint = syncErrorHint(err.message)
            ErrorLine("Market sync failed ${whenText(err.at)}: ${err.message}${if (hint.isNotEmpty()) ". $hint" else ""}")
        }
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("VIX term structure", style = Type.label, color = av.fgMuted)
                    if (term.stress) Text(STRESS_NOTE, style = Type.caption, color = av.warn)
                }
                CurveChart(
                    term.points.map { CurvePoint(it.label, listOf(it.last, it.prev)) },
                    listOf(CurveLine("Today", chartColor(0)), CurveLine("Prev close", av.fgMuted)),
                    ::num, "VIX term structure, today and previous close",
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    term.points.forEach { p ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(p.label, style = Type.caption, color = av.fgMuted)
                            Text(p.last?.let(::num) ?: "-", style = Type.subheadline.merge(tnum), color = av.fg)
                            Text(p.dayAbs?.let(::sign) ?: "", style = Type.caption.merge(tnum), color = tone(p.dayAbs))
                        }
                    }
                }
                IndexHead()
                INDEX_SYMBOLS.forEach { IndexRow(it, market.quotes[it]) }
            }
        }
    }
}

@Composable
private fun Cell(text: String, color: androidx.compose.ui.graphics.Color, style: TextStyle, modifier: Modifier) =
    Text(text, modifier, style = style.merge(tnum), color = color, textAlign = TextAlign.End, maxLines = 1)

@Composable
private fun IndexHead() {
    Row(Modifier.fillMaxWidth().padding(top = Tokens.sp3)) {
        Text("Index", Modifier.width(Tokens.sp16 * 2), style = Type.caption, color = av.fgMuted)
        listOf("Last", "Day", "YTD").forEach { Cell(it, av.fgMuted, Type.caption, Modifier.weight(1f)) }
    }
}

@Composable
private fun IndexRow(symbol: String, q: Quote?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(symbol, Modifier.width(Tokens.sp16 * 2), style = Type.subheadline, color = av.fg)
        Cell(q?.last?.let(::num) ?: "-", av.fg, Type.subheadline, Modifier.weight(1f))
        Cell(q?.dayAbs?.let { d -> sign(d) + (q.dayPct?.let { " ${sign(it)}%" } ?: "") } ?: "-", tone(q?.dayAbs), Type.subheadline, Modifier.weight(1f))
        Cell(q?.ytdPct?.let { "${sign(it)}%" } ?: "-", tone(q?.ytdPct), Type.subheadline, Modifier.weight(1f))
    }
}
