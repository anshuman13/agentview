package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.workspace.ErrorHint

// Markets view (web/src/finance/Markets.tsx): the macro strip, then one section per index region with day, 1M, YTD, 1Y and a 3-month sparkline.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun fmt(n: Double, d: Int) = NumberFormat.getNumberInstance(NB).apply { minimumFractionDigits = d; maximumFractionDigits = d }.format(n)
private fun num(n: Double) = fmt(n, if (Math.abs(n) < 10) 4 else 2)
private fun pctText(n: Double?) = if (n == null) "-" else "${if (n > 0) "+" else ""}${fmt(n, 2)}%"
private fun lastText(r: WorldRow) = r.last?.let { if (r.kind == "rate") "${fmt(it, 2)}%" else num(it) } ?: "-"
private fun noData(r: WorldRow) = if (r.status == "unavailable") "No data from IB" else "Not synced yet"
private fun tags(r: WorldRow) = listOfNotNull(r.via, r.label, r.day?.takeIf { r.stale }?.let { "quote from $it" }).joinToString(" · ")
private fun whenText(t: Long) = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private fun shown(r: WorldRow) = r.status == "ok" && r.last != null
private val TILE_W = 112.dp
private val PRICE_W = 76.dp

@Composable
private fun tone(n: Double?) = when { n == null || n == 0.0 -> av.fg; n > 0 -> av.gain; else -> av.loss }

fun LazyListScope.markets(world: WorldView?, error: String, companiesView: String, onCompaniesView: (String) -> Unit, onOpen: (String) -> Unit) {
    item(key = "world-error") { ErrorHint(error.takeIf { it.isNotEmpty() }?.let { "Could not load markets: $it" } ?: "") }
    if (world == null) { if (error.isEmpty()) item(key = "world-loading") { Loading("Loading markets…") }; return }
    item(key = "macro") { MacroStrip(world.macro, onOpen) }
    world.regions.filter { it.rows.isNotEmpty() }.forEach { s -> region(s, onOpen) }
    if (world.companies.rows.isNotEmpty()) companies(world.companies, companiesView, onCompaniesView, onOpen)
}

private fun capText(n: Double?) = when {
    n == null -> "-"
    n >= 1e12 -> "$" + NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 2 }.format(n / 1e12) + "T"
    else -> "$" + NumberFormat.getNumberInstance(NB).format(Math.round(n / 1e9)) + "B"
}
private fun shortDate(day: String?) = day?.let { runCatching { LocalDate.parse(it).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)) }.getOrDefault(it) } ?: "-"
private fun heatTile(r: WorldRow) = HeatTile(
    r.key, r.cap ?: 0.0, r.symbol, pctText(r.changes.day), heatStep(r.changes.day),
    "${r.name}: ${r.last?.let { "${num(it)} ${r.currency}" } ?: "-"}, ${pctText(r.changes.day)}",
)

// Biggest companies: a Heatmap / Table switch, the treemap by market cap with its legend, or rows sorted by cap.
private fun LazyListScope.companies(s: WorldSection, view: String, onView: (String) -> Unit, onOpen: (String) -> Unit) {
    val rows = s.rows.sortedByDescending { it.cap ?: -1.0 }
    item(key = "companies-h") {
        Column {
            Head("Biggest companies", s)
            Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                listOf("heatmap" to "Heatmap", "table" to "Table").forEach { (v, label) -> Chip(label, { onView(v) }, on = view == v) }
            }
        }
    }
    if (view == "table") lazyGroup(rows, { "company:${it.key}" }) { r -> CompanyRow(r, onOpen) }
    else item(key = "companies-heat") {
        val sized = rows.filter { it.status == "ok" && it.cap != null }
        val notSized = rows.size - sized.size
        Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
            HeatLegend()
            if (sized.isNotEmpty()) Treemap(sized.map(::heatTile), "Biggest companies by market cap, coloured by day change", onOpen)
            else Text("No market caps yet", style = Type.caption, color = av.fgMuted)
            Text("Size: shares outstanding as of ${shortDate(s.sharesAsOf)}${if (notSized > 0) " · $notSized not sized" else ""}", style = Type.caption, color = av.fgMuted)
        }
    }
}

@Composable
private fun CompanyRow(r: WorldRow, onOpen: (String) -> Unit) {
    val extra = tags(r)
    val meta = if (shown(r)) buildAnnotatedString {
        append(listOf(r.country, capText(r.cap)).filter { it.isNotEmpty() }.joinToString(" · "))
        append(" · YTD ")
        pushStyle(SpanStyle(color = tone(r.changes.ytd), fontFeatureSettings = "tnum"))
        append(pctText(r.changes.ytd))
        pop()
        if (extra.isNotEmpty()) append("\n$extra")
    } else listOfNotNull(r.country.ifEmpty { null }, extra.ifEmpty { null }, noData(r) + (r.reason?.let { " ($it)" } ?: "")).joinToString("\n")
    ListRow(
        r.name, meta, fitState = true, metaLines = 3,
        state = if (shown(r)) { {
            Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                Text("${lastText(r)} ${r.currency}", style = Type.subheadline.merge(tnum), color = av.fg)
                Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day))
            }
        } } else null,
        onClick = { onOpen(r.key) },
    )
}

@Composable
private fun Head(label: String, s: WorldSection) {
    SectionHeader(label, action = { Text(s.asOf?.let { "as of ${whenText(it)}" } ?: "not synced yet", style = Type.caption, color = av.fgMuted) })
    s.error?.let { e ->
        val hint = syncErrorHint(e)
        Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
            AvIcon("error", null, Tokens.iconSm, tint = av.err)
            Text("Last sync failed: $e${if (hint.isNotEmpty()) ". $hint" else ""}", style = Type.caption, color = av.err)
        }
    }
}

@Composable
private fun MacroStrip(s: WorldSection, onOpen: (String) -> Unit) {
    Column {
        Head("Macro", s)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp8),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
        ) { s.rows.forEach { MacroTile(it, onOpen) } }
    }
}

@Composable
private fun MacroTile(r: WorldRow, onOpen: (String) -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val extra = tags(r)
    Column(
        Modifier.width(TILE_W).clip(shape).border(Tokens.hairline, av.border, shape).clickable { onOpen(r.key) }.padding(horizontal = Tokens.sp5, vertical = Tokens.sp3),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp1),
    ) {
        Text(r.name, style = Type.caption, color = av.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (shown(r)) {
            Text(lastText(r), style = Type.callout.merge(tnum), color = av.fg, maxLines = 1)
            Text(pctText(r.changes.day), style = Type.caption.merge(tnum), color = tone(r.changes.day), maxLines = 1)
            if (extra.isNotEmpty()) Text(extra, style = Type.caption, color = av.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        } else Text(noData(r), style = Type.caption, color = av.fgMuted, maxLines = 2)
    }
}

private fun LazyListScope.region(s: WorldSection, onOpen: (String) -> Unit) {
    val name = s.name ?: ""
    item(key = "region-h:$name") { Head(name, s) }
    lazyGroup(s.rows, { "region:$name:${it.key}" }) { r -> IndexRow(r, onOpen) }
}

@Composable
private fun IndexRow(r: WorldRow, onOpen: (String) -> Unit) {
    val extra = tags(r)
    val c = r.changes
    val meta = if (shown(r)) buildAnnotatedString {
        listOf("1M" to c.m1, "YTD" to c.ytd, "1Y" to c.y1).forEachIndexed { i, (label, v) ->
            if (i > 0) append(" · ")
            append("$label ")
            pushStyle(SpanStyle(color = tone(v), fontFeatureSettings = "tnum"))
            append(pctText(v))
            pop()
        }
        if (extra.isNotEmpty()) append("\n$extra")
    } else listOfNotNull(extra.ifEmpty { null }, noData(r) + (r.reason?.let { " ($it)" } ?: "")).joinToString("\n")
    ListRow(
        r.name, meta, fitState = true, metaLines = 3,
        state = if (shown(r)) { {
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
                SparkChart(r.spark, Modifier.semantics { contentDescription = "${r.name}, 3 months" })
                Column(Modifier.widthIn(min = PRICE_W), horizontalAlignment = Alignment.End) {
                    Text(lastText(r), style = Type.subheadline.merge(tnum), color = av.fg)
                    Text(pctText(c.day), style = Type.caption.merge(tnum), color = tone(c.day))
                }
            }
        } } else null,
        onClick = { onOpen(r.key) },
    )
}
