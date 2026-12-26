package no.pradhan.agentview.nativeapp.finance.portfolio

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.Chip
import io.github.anshuman13.tilework.ChipRow
import io.github.anshuman13.tilework.DateDialog
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.lazyGroup
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.stateLine
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.Account
import no.pradhan.agentview.nativeapp.finance.FinanceData
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.HOLDING_SORTS
import no.pradhan.agentview.nativeapp.finance.HoldingRow
import no.pradhan.agentview.nativeapp.finance.TXN_TYPES
import no.pradhan.agentview.nativeapp.finance.TxnFilter
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.finance.dividendsAndFees
import no.pradhan.agentview.nativeapp.finance.factsMenu
import no.pradhan.agentview.nativeapp.finance.filterTxns
import no.pradhan.agentview.nativeapp.finance.holdingRows
import no.pradhan.agentview.nativeapp.finance.nokText
import no.pradhan.agentview.nativeapp.finance.staleness
import no.pradhan.agentview.nativeapp.finance.summary
import no.pradhan.agentview.nativeapp.finance.syncErrorHint
import no.pradhan.agentview.nativeapp.finance.tone
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val HUNDRED = 100
private const val QTY_DECIMALS = 4
private const val TXN_PAGE = 100

// The pages under Portfolio: accounts, holdings with their returns, transactions, and dividends and fees.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun pct(share: Double) = "${Math.round(share * HUNDRED)}%"
private fun qty(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = QTY_DECIMALS }.format(n)
private fun money(n: Double, currency: String) = "${NumberFormat.getNumberInstance(
    NB
).apply { maximumFractionDigits = 2 }.format(n)} $currency"
private fun plus(n: Double) = if (n > 0) "+" else ""

private fun accountName(a: Account) = if (a.name == a.id || a.name.isEmpty()) a.id else "${a.name} · ${a.id}"
private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun shortDay(day: String) = runCatching { LocalDate.parse(day).format(SHORT_DAY) }.getOrDefault(day)
private fun errorTime(t: Long) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private val SORT_LABEL = mapOf("value" to "Value", "gain" to "Gain", "weight" to "Weight")

@Composable
internal fun PortfolioList(
    hub: Hub,
    page: FinancePage,
    view: PortfolioView,
    onRetry: () -> Unit,
    onOpen: (String) -> Unit
) {
    var sort by rememberSaveable { mutableStateOf(HOLDING_SORTS[0]) }
    var filter by remember { mutableStateOf(TxnFilter()) }
    var limit by remember { mutableIntStateOf(TXN_PAGE) }
    val data = view.load.data
    LazyColumn(Modifier.fillMaxSize()) {
        if (data == null) {
            item(key = "wait") { Waiting("your portfolio", view.load.error, onRetry) }
            return@LazyColumn
        }
        when (page) {
            FinancePage.Accounts -> accounts(data, view.mine, view.now)
            FinancePage.Holdings -> {
                item(key = "allocation") { Allocation(data, view.market) }
                holdings(data, sort, onOpen) { sort = it }
                item(key = "returns") { Returns(hub, data, view.now) }
            }
            FinancePage.Transactions -> {
                val narrow = { f: TxnFilter ->
                    filter = f
                    limit = TXN_PAGE
                }
                transactions(data, filter, limit, narrow) { limit += TXN_PAGE }
            }
            else -> dividendsFees(data)
        }
    }
}

private fun LazyListScope.accounts(data: FinanceData, mine: Boolean, now: Long) {
    val shares = summary(data).byAccount.associateBy { it.key }
    lazyGroup(data.accounts, { "account:${it.id}" }) { a ->
        val value = if (mine) shares[a.id]?.let { nokText(it.valueNok) } ?: "No holdings" else null
        AccountRow(a, value, now)
    }
}

@Composable
private fun updatedLine(a: Account, now: Long): AnnotatedString {
    val st = staleness(a.updatedAt, now)
    return stateLine(st.text, if (st.stale) palette.warn else palette.metaFg, a.source)
}

@Composable
private fun AccountRow(a: Account, value: String?, now: Long) = ListRow(
    accountName(a),
    updatedLine(a, now),
    state = value?.let { { Text(it, style = Type.subheadline.merge(tnum), color = palette.fg) } },
    fitState = true,
    below = a.lastError?.let { e ->
        {
            val hint = syncErrorHint(e.message)
            TileworkIcon("error", null, Tokens.iconSm, tint = palette.err)
            Text(
                "Sync failed ${errorTime(e.at)}: ${e.message}${if (hint.isNotEmpty()) ". $hint" else ""}",
                style = Type.caption,
                color = palette.err
            )
        }
    }
)

private fun LazyListScope.holdings(
    data: FinanceData,
    sort: String,
    onOpen: (String) -> Unit,
    onSort: (String) -> Unit
) {
    val rows = holdingRows(data, sort)
    val many = data.accounts.size > 1
    item(key = "holdings-sort") {
        ChipRow { HOLDING_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { onSort(s) }, on = s == sort) } }
    }
    if (rows.isEmpty()) {
        item(key = "holdings-none") { HintLine("No holdings") }
        return
    }
    lazyGroup(rows, { "holding:${it.accountId}:${it.symbol.ifEmpty { it.name }}" }) { r ->
        val meta = listOfNotNull(
            r.symbol.takeIf { r.name.isNotEmpty() && it.isNotEmpty() },
            if (many) r.accountId else "${qty(r.quantity)} held",
        ).joinToString(" · ")
        ListRow(
            r.name.ifEmpty { r.symbol },
            meta,
            fitState = true,
            menu = factsMenu(
                "${qty(r.quantity)} held",
                r.costNok?.let { "cost ${nokText(it)}" },
                r.weight?.let { "weight ${pct(it)}" }
            ),
            state = { HoldingValue(r, sort == "weight") },
            onClick = r.symbol.takeIf { it.isNotEmpty() }?.let { s -> { onOpen(s) } },
        )
    }
}

@Composable
private fun HoldingValue(r: HoldingRow, byWeight: Boolean) {
    Column(horizontalAlignment = Alignment.End) {
        Text(
            if (r.valueNok == null) money(r.valueLocal, r.currency) else nokText(r.valueNok),
            style = Type.subheadline.merge(tnum),
            color = palette.fg
        )
        val pctText = r.gainPct?.let { " ${plus(it)}${Math.round(it)}%" } ?: ""
        val gain = r.gainNok?.let { g -> plus(g) + nokText(g) + pctText }
        Text(
            (if (byWeight) r.weight?.let { pct(it) } else gain) ?: "-",
            style = Type.caption.merge(tnum),
            color = if (byWeight) palette.fgMuted else tone(r.gainNok)
        )
    }
}

private fun LazyListScope.transactions(
    data: FinanceData,
    f: TxnFilter,
    limit: Int,
    onFilter: (TxnFilter) -> Unit,
    onMore: () -> Unit
) {
    val rows = filterTxns(data.txns, f)
    val many = data.accounts.size > 1
    val filtered =
        f.account.isNotEmpty() || f.type.isNotEmpty() || f.text.isNotBlank() || f.from.isNotEmpty() || f.to.isNotEmpty()
    item(key = "txns-filter") { TxnFilters(data, f, many, onFilter) }
    if (filtered) {
        item(key = "txns-match") {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("${rows.size} of ${data.txns.size}", style = Type.caption.merge(tnum), color = palette.fgMuted)
                Button("Clear", { onFilter(TxnFilter()) }, size = ButtonSize.Sm)
            }
        }
    }
    if (rows.isEmpty()) {
        item(
            key = "txns-none"
        ) { HintLine(if (data.txns.isEmpty()) "No transactions" else "No transactions match") }
        return
    }
    lazyGroup(rows.take(limit), { "txn:${it.key}" }) { t ->
        ListRow(
            t.name.ifEmpty { t.symbol.ifEmpty { "-" } },
            "${t.date} · ${t.type}",
            fitState = true,
            menu = factsMenu(
                t.symbol.takeIf { t.name.isNotEmpty() },
                t.quantity.takeIf { it != 0.0 }?.let { "${qty(it)} units" },
                t.fee.takeIf { it > 0 }?.let { "fee ${money(it, t.currency)}" },
                t.accountId.takeIf { many }
            ),
            state = {
                Column(horizontalAlignment = Alignment.End) {
                    Text(money(t.amount, t.currency), style = Type.subheadline.merge(tnum), color = palette.fg)
                    t.amountNok?.takeIf { t.currency != "NOK" }?.let {
                        Text(nokText(it), style = Type.caption.merge(tnum), color = tone(it))
                    }
                }
            },
        )
    }
    if (rows.size > limit) {
        item(key = "txns-more") {
            MoreRow("Show ${minOf(TXN_PAGE, rows.size - limit)} more", onMore, start = Tokens.listPad)
        }
    }
}

@Composable
private fun TxnFilters(data: FinanceData, f: TxnFilter, many: Boolean, onFilter: (TxnFilter) -> Unit) {
    Column {
        SearchField(f.text, { onFilter(f.copy(text = it)) }, "Name or symbol")
        Row(
            Modifier.fillMaxWidth().horizontalScroll(
                rememberScrollState()
            ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (many) {
                PickChip(
                    data.accounts.firstOrNull { it.id == f.account }?.let { accountName(it) } ?: "All accounts",
                    f.account.isNotEmpty(),
                    listOf("" to "All accounts") + data.accounts.map { it.id to accountName(it) },
                    f.account,
                ) { onFilter(f.copy(account = it)) }
            }
            PickChip(
                if (f.type.isEmpty()) "All types" else f.type.replaceFirstChar { it.uppercase() },
                f.type.isNotEmpty(),
                listOf("" to "All types") + TXN_TYPES.map { it to it.replaceFirstChar { c -> c.uppercase() } },
                f.type,
            ) { onFilter(f.copy(type = it)) }
            DateChip("From", f.from) { onFilter(f.copy(from = it)) }
            DateChip("To", f.to) { onFilter(f.copy(to = it)) }
        }
    }
}

@Composable
private fun PickChip(
    text: String,
    on: Boolean,
    options: List<Pair<String, String>>,
    value: String,
    onPick: (String) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Chip(text, { open = true }, on = on, trailingIcon = "chevron-down")
        Menu(open, { open = false }) {
            options.forEach { (v, label) ->
                MenuItem(label, "", {
                    open = false
                    onPick(v)
                }, checked = v == value)
            }
        }
    }
}

@Composable
private fun DateChip(label: String, value: String, onPick: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    Chip(
        if (value.isEmpty()) label else "$label ${shortDay(value)}",
        { picking = true },
        on = value.isNotEmpty(),
        icon = "calendar"
    )
    if (picking) {
        DateDialog(
            runCatching { LocalDate.parse(value) }.getOrDefault(LocalDate.now()),
            "OK",
            "Clear",
            onConfirm = { d ->
                onPick(d?.toString() ?: "")
                picking = false
            },
            onDismissButton = {
                onPick("")
                picking = false
            },
            onDismiss = { picking = false },
        )
    }
}

private fun LazyListScope.dividendsFees(data: FinanceData) {
    val df = dividendsAndFees(data)
    if (df.years.isEmpty()) return
    if (df.note.isNotEmpty()) item(key = "df-note") { HintLine(df.note) }
    lazyGroup(df.years, { "year:${it.year}" }) { y ->
        ListRow(
            y.year,
            "Tax ${nokText(y.taxNok)} · Fees ${nokText(y.feesNok)}",
            fitState = true,
            menu = factsMenu("Interest ${nokText(y.interestNok)}"),
            state = { Text(nokText(y.dividendsNok), style = Type.subheadline.merge(tnum), color = palette.fg) }
        )
    }
    if (df.byInstrument.isEmpty()) return
    item(key = "df-inst-h") { SectionHeader("Dividends per holding") }
    lazyGroup(df.byInstrument, { "div:${it.symbol.ifEmpty { it.name }}" }) { d ->
        ListRow(
            d.name.ifEmpty { d.symbol },
            "${d.count} ${if (d.count == 1) "payment" else "payments"} · last ${d.lastDate}",
            fitState = true,
            menu = factsMenu(d.symbol.takeIf { d.name.isNotEmpty() }),
            state = { Text(nokText(d.dividendsNok), style = Type.subheadline.merge(tnum), color = palette.fg) }
        )
    }
}
