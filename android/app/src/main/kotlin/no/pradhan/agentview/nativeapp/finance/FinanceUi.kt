package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.askCodex
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.DateDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody

// Finance (web/src/finance/Finance.tsx): the IB portfolio in NOK. Sections in web order: header, accounts, value, holdings, transactions, dividends and fees.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun nok(n: Double) = "${NumberFormat.getIntegerInstance(NB).format(Math.round(n))} NOK"
private fun pct(share: Double) = "${Math.round(share * 100)}%"
private fun qty(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 4 }.format(n)
private fun money(n: Double, currency: String) = "${NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 2 }.format(n)} $currency"
private fun plus(n: Double) = if (n > 0) "+" else ""
private fun accountName(a: Account) = if (a.name == a.id || a.name.isEmpty()) a.id else "${a.name} · ${a.id}"
private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun shortDay(day: String) = runCatching { LocalDate.parse(day).format(SHORT_DAY) }.getOrDefault(day)
private fun errorTime(t: Long) = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private const val TXN_PAGE = 100
private val SORT_LABEL = mapOf("value" to "Value", "gain" to "Gain", "weight" to "Weight")

@Composable
private fun chartColor(i: Int) = listOf(av.chart1, av.chart2, av.chart3, av.chart4, av.chart5, av.chart6)[i % 6]
@Composable
private fun signedColor(n: Double?) = when { n == null || n == 0.0 -> av.fg; n > 0 -> av.ok; else -> av.err }

@Composable
fun FinanceScreen(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("finance") { parseFinance(hub.api.get("/api/finance")) }
    val data = load.data
    var range by rememberSaveable { mutableStateOf("1Y") }
    var sort by rememberSaveable { mutableStateOf("value") }
    var filter by remember { mutableStateOf(TxnFilter()) }
    var limit by remember { mutableIntStateOf(TXN_PAGE) }
    val scope = rememberCoroutineScope()
    val upload = rememberStatementUpload(hub, reload)
    LaunchedEffect(data) { if (data?.syncing == true) { delay(2500); reload() } }
    val sync = {
        if (hub.readOnly) hub.notice.value = READ_ONLY_SENT
        else scope.launch {
            hub.notice.value = runCatching { messageOf(hub.api.post("/api/finance/sync", "{}")) }.getOrElse { it.message ?: "Sync failed" }
            reload()
        }
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Finance", onBack, icon = "graph-line", hue = av.cFinance) {
            IconBtn("refresh", "Refresh", reload)
            MoreButton { close ->
                if (!hub.readOnly && data != null && data.accounts.isNotEmpty()) MenuItem("Ask Claude", "sparkle", { close(); hub.askCodex(financeAsk(data, System.currentTimeMillis()), "personal") })
                MenuItem(if (data?.syncing == true) "Syncing…" else "Sync now", "sync", { close(); sync() }, enabled = data?.syncing != true)
                MenuItem("Upload statement", "cloud-upload", { close(); upload() })
            }
        }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (data == null) { if (load.error.isEmpty()) item { Loading("Loading finance…") } }
                else if (data.accounts.isEmpty()) item { EmptyState("No finance data yet", "The daily IB sync fills this page, or upload an activity statement", icon = "graph-line", small = false, hue = av.cFinance, action = { Button("Upload statement", upload) }) }
                else {
                    val now = System.currentTimeMillis()
                    val s = summary(data)
                    item(key = "head") { Header(s) }
                    accounts(data, s, now)
                    item(key = "value") { ValueChart(data, range, now) { range = it } }
                    holdings(data, sort) { sort = it }
                    transactions(data, filter, limit, { filter = it; limit = TXN_PAGE }, { limit += TXN_PAGE })
                    dividendsFees(data)
                }
            }
        }
    }
}

@Composable
private fun Header(s: Summary) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text("Total", style = Type.label, color = av.fgMuted)
        Text(nok(s.totalNok), style = Type.display.merge(tnum), color = av.fg)
        if (s.note.isNotEmpty()) Text(s.note, style = Type.caption, color = av.fgMuted)
        Shares("Accounts", s.byAccount)
        Shares("Currencies", s.byCurrency)
    }
}

@Composable
private fun Shares(label: String, rows: List<Share>) {
    if (rows.size < 2) return
    Row(Modifier.fillMaxWidth().padding(top = Tokens.sp3).height(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusPill)), horizontalArrangement = Arrangement.spacedBy(Tokens.sp1)) {
        rows.forEachIndexed { i, r -> Box(Modifier.weight(r.share.toFloat().coerceAtLeast(0.005f)).fillMaxHeight().background(chartColor(i))) }
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = Type.label, color = av.fgMuted)
        rows.forEachIndexed { i, r ->
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(Tokens.sp3).clip(RoundedCornerShape(Tokens.radiusSm)).background(chartColor(i)))
                Text(r.label, style = Type.caption, color = av.fg)
                Text(nok(r.valueNok), style = Type.caption.merge(tnum), color = av.fgMuted)
                Text(pct(r.share), style = Type.caption.merge(tnum), color = av.fgMuted)
            }
        }
    }
}

private fun LazyListScope.accounts(data: FinanceData, s: Summary, now: Long) {
    val shares = s.byAccount.associateBy { it.key }
    item(key = "accounts-h") { SectionHeader("Accounts", data.accounts.size.toString()) }
    lazyGroup(data.accounts, { "account:${it.id}" }, lead = true) { a ->
        val st = staleness(a.updatedAt, now)
        val meta = androidx.compose.ui.text.buildAnnotatedString {
            if (st.stale) pushStyle(androidx.compose.ui.text.SpanStyle(color = av.warn))
            append(st.text)
            if (st.stale) pop()
            if (a.source.isNotEmpty()) append(" · ${a.source}")
        }
        ListRow(
            accountName(a), meta,
            leading = { AvIcon("graph-line", null) },
            state = { Text(shares[a.id]?.let { nok(it.valueNok) } ?: "No holdings", style = Type.subheadline.merge(tnum), color = av.fg) },
            fitState = true,
            below = a.lastError?.let { e ->
                {
                    val hint = syncErrorHint(e.message)
                    AvIcon("error", null, Tokens.iconSm, tint = av.err)
                    Text("Sync failed ${errorTime(e.at)}: ${e.message}${if (hint.isNotEmpty()) ". $hint" else ""}", style = Type.caption, color = av.err)
                }
            },
        )
    }
}

@Composable
private fun ValueChart(data: FinanceData, range: String, now: Long, onRange: (String) -> Unit) {
    val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()
    val pts = remember(data.snapshots, range, today) { valueSeries(data.snapshots, range, today) }
    Column {
        SectionHeader("Value", action = { SERIES_RANGES.forEach { r -> Chip(r, { onRange(r) }, on = r == range) } })
        if (pts.isEmpty()) { Hint("No values in this range"); return@Column }
        val values = pts.map { it.valueNok }
        val lo = values.min()
        val hi = values.max()
        val span = if (hi - lo == 0.0) 1.0 else hi - lo
        val change = if (pts.size > 1) values.last() - values.first() else 0.0
        Group {
            Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp3)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                    Text("${plus(change)}${nok(change)}", style = Type.callout.merge(tnum), color = signedColor(change))
                    Text("${shortDay(pts.first().day)} - ${shortDay(pts.last().day)}", Modifier.weight(1f), style = Type.caption, color = av.fgMuted, maxLines = 1)
                }
                Text(nok(hi), style = Type.caption.merge(tnum), color = av.fgMuted)
                val line = when (lineTone(change)) { "ok" -> av.ok; "err" -> av.err; else -> av.accent }
                val grid = av.border
                Canvas(Modifier.fillMaxWidth().height(Tokens.spark).semantics { contentDescription = "Total value in NOK, $range" }) {
                    for (f in listOf(0.05f, 0.5f, 0.95f)) drawLine(grid, Offset(0f, size.height * f), Offset(size.width, size.height * f), 1f)
                    val path = Path()
                    pts.forEachIndexed { i, p ->
                        val x = if (pts.size > 1) i.toFloat() / (pts.size - 1) * size.width else size.width / 2
                        val y = (0.95f - ((p.valueNok - lo) / span).toFloat() * 0.9f) * size.height
                        if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                        if (pts.size == 1) path.lineTo(x + 1f, y)
                    }
                    drawPath(path, line, style = Stroke(Tokens.stroke.toPx(), join = StrokeJoin.Round))
                }
                Text(nok(lo), style = Type.caption.merge(tnum), color = av.fgMuted)
            }
        }
    }
}

private fun LazyListScope.holdings(data: FinanceData, sort: String, onSort: (String) -> Unit) {
    val rows = holdingRows(data, sort)
    val many = data.accounts.size > 1
    item(key = "holdings-h") { SectionHeader("Holdings", rows.size.toString(), action = { HOLDING_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { onSort(s) }, on = s == sort) } }) }
    if (rows.isEmpty()) { item(key = "holdings-none") { Hint("No holdings") }; return }
    lazyGroup(rows, { "holding:${it.accountId}:${it.symbol.ifEmpty { it.name }}" }) { r ->
        val meta = listOfNotNull(r.symbol.takeIf { r.name.isNotEmpty() && it.isNotEmpty() }, "${qty(r.quantity)} held", r.costNok?.let { "cost ${nok(it)}" }, r.accountId.takeIf { many }).joinToString(" · ")
        ListRow(
            r.name.ifEmpty { r.symbol }, meta, fitState = true,
            state = {
                Column(horizontalAlignment = Alignment.End) {
                    Text(if (r.valueNok == null) money(r.valueLocal, r.currency) else nok(r.valueNok), style = Type.subheadline.merge(tnum), color = av.fg)
                    val gain = r.gainNok?.let { g -> "${plus(g)}${nok(g)}${r.gainPct?.let { " ${plus(it)}${Math.round(it)}%" } ?: ""}" }
                    Text(listOfNotNull(gain, r.weight?.let { pct(it) }).joinToString(" · ").ifEmpty { "-" }, style = Type.caption.merge(tnum), color = signedColor(r.gainNok))
                }
            },
        )
    }
}

private fun LazyListScope.transactions(data: FinanceData, f: TxnFilter, limit: Int, onFilter: (TxnFilter) -> Unit, onMore: () -> Unit) {
    val rows = filterTxns(data.txns, f)
    val many = data.accounts.size > 1
    val filtered = f.account.isNotEmpty() || f.type.isNotEmpty() || f.text.isNotBlank() || f.from.isNotEmpty() || f.to.isNotEmpty()
    item(key = "txns-h") {
        SectionHeader("Transactions", rows.size.toString(), action = if (filtered) { { Button("Clear", { onFilter(TxnFilter()) }, size = ButtonSize.Sm) } } else null)
    }
    item(key = "txns-filter") { TxnFilters(data, f, many, onFilter) }
    if (rows.isEmpty()) { item(key = "txns-none") { Hint(if (data.txns.isEmpty()) "No transactions" else "No transactions match") }; return }
    lazyGroup(rows.take(limit), { "txn:${it.key}" }) { t ->
        val meta = listOfNotNull(t.date, t.type, t.symbol.takeIf { t.name.isNotEmpty() && it.isNotEmpty() }, t.quantity.takeIf { it != 0.0 }?.let { qty(it) }, t.accountId.takeIf { many }).joinToString(" · ")
        ListRow(
            t.name.ifEmpty { t.symbol.ifEmpty { "-" } }, meta, fitState = true,
            state = {
                Column(horizontalAlignment = Alignment.End) {
                    Text(money(t.amount, t.currency), style = Type.subheadline.merge(tnum), color = av.fg)
                    val sub = listOfNotNull(t.amountNok?.let { nok(it) }.takeIf { t.currency != "NOK" }, t.fee.takeIf { it > 0 }?.let { "fee ${money(it, t.currency)}" }).joinToString(" · ")
                    if (sub.isNotEmpty()) Text(sub, style = Type.caption.merge(tnum), color = if (t.fee > 0) av.fgMuted else signedColor(t.amountNok))
                }
            },
        )
    }
    if (rows.size > limit) item(key = "txns-more") {
        Box(Modifier.fillMaxWidth().padding(bottom = Tokens.sp8), contentAlignment = Alignment.Center) {
            Button("Show ${minOf(TXN_PAGE, rows.size - limit)} more of ${rows.size - limit}", onMore, size = ButtonSize.Sm)
        }
    }
}

@Composable
private fun TxnFilters(data: FinanceData, f: TxnFilter, many: Boolean, onFilter: (TxnFilter) -> Unit) {
    Column {
        SearchField(f.text, { onFilter(f.copy(text = it)) }, "Name or symbol")
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2), horizontalArrangement = Arrangement.spacedBy(Tokens.sp3), verticalAlignment = Alignment.CenterVertically) {
            if (many) PickChip(
                data.accounts.firstOrNull { it.id == f.account }?.let { accountName(it) } ?: "All accounts", f.account.isNotEmpty(),
                listOf("" to "All accounts") + data.accounts.map { it.id to accountName(it) }, f.account,
            ) { onFilter(f.copy(account = it)) }
            PickChip(
                if (f.type.isEmpty()) "All types" else f.type.replaceFirstChar { it.uppercase() }, f.type.isNotEmpty(),
                listOf("" to "All types") + TXN_TYPES.map { it to it.replaceFirstChar { c -> c.uppercase() } }, f.type,
            ) { onFilter(f.copy(type = it)) }
            DateChip("From", f.from) { onFilter(f.copy(from = it)) }
            DateChip("To", f.to) { onFilter(f.copy(to = it)) }
        }
    }
}

@Composable
private fun PickChip(text: String, on: Boolean, options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Chip(text, { open = true }, on = on, trailingIcon = "chevron-down")
        Menu(open, { open = false }) {
            options.forEach { (v, label) -> MenuItem(label, "", { open = false; onPick(v) }, checked = v == value) }
        }
    }
}

@Composable
private fun DateChip(label: String, value: String, onPick: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    Chip(if (value.isEmpty()) label else "$label ${shortDay(value)}", { picking = true }, on = value.isNotEmpty(), icon = "calendar")
    if (picking) DateDialog(
        runCatching { LocalDate.parse(value) }.getOrDefault(LocalDate.now()), "OK", "Clear",
        onConfirm = { d -> onPick(d?.toString() ?: ""); picking = false },
        onDismissButton = { onPick(""); picking = false },
        onDismiss = { picking = false },
    )
}

private fun LazyListScope.dividendsFees(data: FinanceData) {
    val df = dividendsAndFees(data)
    if (df.years.isEmpty()) return
    item(key = "df-h") {
        Column {
            SectionHeader("Dividends and fees")
            if (df.note.isNotEmpty()) Hint(df.note)
        }
    }
    lazyGroup(df.years, { "year:${it.year}" }) { y ->
        ListRow(y.year, "Tax ${nok(y.taxNok)} · Fees ${nok(y.feesNok)} · Interest ${nok(y.interestNok)}", fitState = true,
            state = { Text(nok(y.dividendsNok), style = Type.subheadline.merge(tnum), color = av.fg) })
    }
    if (df.byInstrument.isEmpty()) return
    item(key = "df-inst-h") { SectionHeader("Dividends per instrument", df.byInstrument.size.toString()) }
    lazyGroup(df.byInstrument, { "div:${it.symbol.ifEmpty { it.name }}" }) { d ->
        val meta = listOfNotNull(d.symbol.takeIf { d.name.isNotEmpty() && it.isNotEmpty() }, "${d.count} ${if (d.count == 1) "payment" else "payments"}", "last ${d.lastDate}").joinToString(" · ")
        ListRow(d.name.ifEmpty { d.symbol }, meta, fitState = true,
            state = { Text(nok(d.dividendsNok), style = Type.subheadline.merge(tnum), color = av.fg) })
    }
}
