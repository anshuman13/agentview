package no.pradhan.agentview.nativeapp.finance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.text.TextStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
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
import no.pradhan.agentview.nativeapp.ui.LocalFlatGroups
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.PageBody
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val HUNDRED = 100
private const val QTY_DECIMALS = 4
private const val SYNC_POLL_MS = 2500L

// Finance (web/src/finance/Finance.tsx): header, then the Markets / Portfolio / Watchlist view chips. Portfolio holds
// the IB portfolio in NOK: total, accounts, value, holdings, portfolio, transactions, dividends and fees.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun nok(n: Double) = "${NumberFormat.getIntegerInstance(NB).format(Math.round(n))} NOK"
private fun pct(share: Double) = "${Math.round(share * HUNDRED)}%"
private fun qty(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = QTY_DECIMALS }.format(n)
private fun money(n: Double, currency: String) = "${NumberFormat.getNumberInstance(
    NB
).apply { maximumFractionDigits = 2 }.format(n)} $currency"
private fun plus(n: Double) = if (n > 0) "+" else ""

// A finance row's facts beyond its two-fact meta line, shown on long press.
internal fun factsMenu(vararg facts: String?): (@Composable ColumnScope.(() -> Unit) -> Unit)? {
    val shown = facts.filterNotNull().filter { it.isNotEmpty() }
    if (shown.isEmpty()) return null
    return { shown.forEach { MenuLabel(it) } }
}

private fun accountName(a: Account) = if (a.name == a.id || a.name.isEmpty()) a.id else "${a.name} · ${a.id}"
private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private fun shortDay(day: String) = runCatching { LocalDate.parse(day).format(SHORT_DAY) }.getOrDefault(day)
private fun errorTime(t: Long) = Instant.ofEpochMilli(
    t
).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.ENGLISH))
private const val TXN_PAGE = 100
private val SORT_LABEL = mapOf("value" to "Value", "gain" to "Gain", "weight" to "Weight")

@Composable
private fun signedColor(n: Double?) = when { n == null || n == 0.0 -> av.fg
    n > 0 -> av.gain
    else -> av.loss }

// Finance lists sit flat on the page, like Codex Tasks.
@Composable
fun FinanceScreen(hub: Hub, onBack: () -> Unit) {
    CompositionLocalProvider(LocalFlatGroups provides true) { FinancePages(hub, onBack) }
}

@Composable
private fun FinancePages(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("finance") { hub.finance.summary() }
    val (marketLoad, reloadMarket) = rememberLoad("finance-market") { hub.finance.market() }
    val (worldLoad, reloadWorld) = rememberLoad("finance-world") { hub.finance.world() }
    val watchRows = remember(
        marketLoad.data
    ) { marketLoad.data?.let { watchMoverRows(it.watchlist, it.quotes) } ?: emptyList() }
    val data = remember(
        load.data,
        marketLoad.data
    ) { load.data?.let { d -> marketLoad.data?.let { namedHoldings(d, it.watchlist) } ?: d } }
    var sort by rememberSaveable { mutableStateOf("value") }
    var fview by rememberSaveable { mutableStateOf(FINANCE_VIEWS[0]) }
    var symbol by rememberSaveable { mutableStateOf<String?>(null) }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    val link by hub.financeLink.collectAsStateWithLifecycle()
    LaunchedEffect(
        link
    ) {
        link?.let {
            fview = it.financeView ?: FINANCE_VIEWS[0]
            page = null
            symbol = it.symbol
            hub.financeLink.value = null
        }
    }
    var filter by remember { mutableStateOf(TxnFilter()) }
    var limit by remember { mutableIntStateOf(TXN_PAGE) }
    val scope = rememberCoroutineScope()
    val upload = rememberStatementUpload(hub, reload)
    LaunchedEffect(data) {
        if (data?.syncing == true) {
            delay(SYNC_POLL_MS)
            reload()
        }
    }
    LaunchedEffect(marketLoad.data) {
        if (marketLoad.data?.syncing == true) {
            delay(SYNC_POLL_MS)
            reloadMarket()
        }
    }
    LaunchedEffect(worldLoad.data) {
        if (worldLoad.data?.syncing == true) {
            delay(SYNC_POLL_MS)
            reloadWorld()
        }
    }
    val sync = {
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
        } else {
            scope.launch {
                hub.notify(hub.finance.sync(fview == "markets").getOrElse { it.message ?: "Sync failed" })
                reload()
                reloadMarket()
                reloadWorld()
            }
        }
    }
    val mine by hub.portfolio.shown.collectAsStateWithLifecycle()
    val personalShown = fview == "personal" && mine
    val (personalLoad, reloadPersonal) = rememberLoad(
        "finance-personal",
        personalShown
    ) { if (personalShown) hub.finance.personal() else null }
    var personalEdit by remember { mutableStateOf<PersonalEdit?>(null) }
    personalEdit?.let { e ->
        personalLoad.data?.let { p ->
            PersonalSheet(
                hub,
                e,
                p.data,
                { personalEdit = null },
                reloadPersonal
            )
        }
    }
    val companiesView by hub.companiesView.view.collectAsStateWithLifecycle()
    val marketsLook by hub.markets.look.collectAsStateWithLifecycle()
    val eye = if (mine) "Hide portfolio" else "Show portfolio"
    val open = { s: String -> symbol = s }
    var searching by remember { mutableStateOf(false) }
    if (searching) SearchSheet(hub, { searching = false }, open)
    symbol?.let { s ->
        if (data != null) {
            return DetailScreen(
                hub,
                s,
                data,
                mine,
                marketLoad.data,
                reloadMarket
            ) { symbol = null }
        }
    }
    val portfolioPage = page?.takeIf { data != null && data.accounts.isNotEmpty() && (mine || it == "accounts") }
    if (portfolioPage != null && data != null) {
        BackHandler { page = null }
        Column(Modifier.fillMaxSize()) {
            PageHeader(PORTFOLIO_PAGES.getValue(portfolioPage), { page = null })
            PageBody {
                LazyColumn(Modifier.fillMaxSize()) {
                    val now = System.currentTimeMillis()
                    when (portfolioPage) {
                        "accounts" -> accounts(data, summary(data), mine, now)
                        "holdings" -> {
                            item(key = "allocation") { Allocation(data, marketLoad.data) }
                            holdings(data, sort, open) { sort = it }
                            item(key = "returns") { Returns(hub, data, now) }
                        }
                        "transactions" -> transactions(
                            data,
                            filter,
                            limit,
                            {
                                filter = it
                                limit = TXN_PAGE
                            },
                            { limit += TXN_PAGE }
                        )
                        else -> dividendsFees(data)
                    }
                }
            }
        }
        return
    }
    Column(Modifier.fillMaxSize()) {
        val asOf = worldLoad.data?.takeIf { fview == "markets" && symbol == null }?.let(::marketsAsOf)
        PageHeader(
            "Finance",
            onBack,
            subtitle = asOf?.let { t -> { SlotText("as of ${marketsTime(t)}", color = av.fgMuted, maxLines = 1) } },
            icon = "graph-line",
            hue = av.cFinance
        ) {
            IconBtn("search", "Search", { searching = true })
            IconBtn(if (mine) "eye-closed" else "eye", eye, { hub.portfolio.set(!mine) })
            IconBtn("refresh", "Refresh", {
                reload()
                reloadMarket()
                reloadWorld()
                reloadPersonal()
            })
            MoreButton { close ->
                val world = worldLoad.data
                if (!hub.readOnly && data != null && data.accounts.isNotEmpty()) {
                    MenuItem(
                        "Ask Claude",
                        "sparkle",
                        {
                            close()
                            hub.askCodex(
                                if (mine || world == null) {
                                    financeAsk(
                                        data,
                                        System.currentTimeMillis(),
                                        !mine
                                    )
                                } else {
                                    marketsAsk(world)
                                },
                                "personal"
                            )
                        }
                    )
                }
                MenuItem(eye, if (mine) "eye-closed" else "eye", {
                    close()
                    hub.portfolio.set(!mine)
                })
                MenuItem(
                    if (data?.syncing == true) "Syncing…" else "Sync now",
                    "sync",
                    {
                        close()
                        sync()
                    },
                    enabled = data?.syncing != true
                )
                MenuItem("Upload statement", "cloud-upload", {
                    close()
                    upload()
                })
            }
        }
        PageBody {
            Column(Modifier.fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(
                        rememberScrollState()
                    ).padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                ) {
                    FINANCE_VIEWS.forEach { v ->
                        Chip(FINANCE_VIEW_LABEL.getValue(v), {
                            fview = v
                            page = null
                        }, on = v == fview)
                    }
                }
                when (fview) {
                    "watchlist" -> WatchlistView(hub, marketLoad.data, marketLoad.error, mine, reloadMarket, open)
                    "portfolio" -> LazyColumn(Modifier.fillMaxSize()) {
                        item { ErrorHint(load.error) }
                        if (data == null) {
                            if (load.error.isEmpty()) {
                                item {
                                    Loading(
                                        "Loading finance…"
                                    )
                                }
                            }
                        } else if (data.accounts.isEmpty()) {
                            item {
                                EmptyState(
                                    "No finance data yet",
                                    "The daily IB sync fills this page, or upload an activity statement",
                                    icon = "graph-line",
                                    small = false,
                                    hue = av.cFinance,
                                    action = { Button("Upload statement", upload) }
                                )
                            }
                        } else {
                            val now = System.currentTimeMillis()
                            if (mine) {
                                item(key = "overview") { Overview(data, now) }
                            } else {
                                item(key = "hidden") { PortfolioHidden { hub.portfolio.set(true) } }
                            }
                            item(key = "rows") { PortfolioRows(data, mine) { page = it } }
                        }
                    }
                    "personal" -> LazyColumn(Modifier.fillMaxSize()) {
                        if (mine) {
                            personal(
                                personalLoad,
                                System.currentTimeMillis(),
                                reloadPersonal,
                                if (hub.readOnly) null else { e -> personalEdit = e }
                            )
                        } else {
                            item(key = "hidden") { PortfolioHidden { hub.portfolio.set(true) } }
                        }
                    }
                    else -> LazyColumn(Modifier.fillMaxSize()) {
                        val acts = MarketsActs(
                            open,
                            hub.companiesView::set,
                            hub.markets::region,
                            hub.markets::toggle,
                        ) { hub.notify(it) }
                        markets(worldLoad.data, worldLoad.error, companiesView, marketsLook, acts, watchRows)
                    }
                }
            }
        }
    }
}

// Stands in for the personal sections while the portfolio is hidden on this device.
@Composable
private fun PortfolioHidden(onShow: () -> Unit) {
    Group {
        ListRow(
            "Portfolio hidden",
            leading = { AvIcon("eye-closed", null) },
            state = { Button("Show", onShow, size = ButtonSize.Sm) },
            fitState = true
        )
    }
}

private fun LazyListScope.accounts(data: FinanceData, s: Summary, mine: Boolean, now: Long) {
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
            accountName(a),
            meta,
            leading = { AvIcon("graph-line", null) },
            state = if (mine) {
                {
                    Text(
                        shares[a.id]?.let { nok(it.valueNok) } ?: "No holdings",
                        style = Type.subheadline.merge(tnum),
                        color = av.fg
                    )
                }
            } else {
                null
            },
            fitState = true,
            below = a.lastError?.let { e ->
                {
                    val hint = syncErrorHint(e.message)
                    AvIcon("error", null, Tokens.iconSm, tint = av.err)
                    Text(
                        "Sync failed ${errorTime(e.at)}: ${e.message}${if (hint.isNotEmpty()) ". $hint" else ""}",
                        style = Type.caption,
                        color = av.err
                    )
                }
            },
        )
    }
}

private fun LazyListScope.holdings(
    data: FinanceData,
    sort: String,
    onOpen: (String) -> Unit,
    onSort: (String) -> Unit
) {
    val rows = holdingRows(data, sort)
    val many = data.accounts.size > 1
    item(
        key = "holdings-h"
    ) {
        SectionHeader(
            "Holdings",
            rows.size.toString(),
            action = { HOLDING_SORTS.forEach { s -> Chip(SORT_LABEL[s] ?: s, { onSort(s) }, on = s == sort) } }
        )
    }
    if (rows.isEmpty()) {
        item(key = "holdings-none") { Hint("No holdings") }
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
                r.costNok?.let { "cost ${nok(it)}" },
                r.weight?.let { "weight ${pct(it)}" }
            ),
            state = { HoldingValue(r, sort == "weight") },
            onClick = r.symbol.takeIf { it.isNotEmpty() }?.let { s -> { onOpen(s) } },
        )
    }
}

// Value trailing, then the gain (or the weight when sorted by Weight).
@Composable
private fun HoldingValue(r: HoldingRow, byWeight: Boolean) {
    Column(horizontalAlignment = Alignment.End) {
        Text(
            if (r.valueNok == null) money(r.valueLocal, r.currency) else nok(r.valueNok),
            style = Type.subheadline.merge(tnum),
            color = av.fg
        )
        val pctText = r.gainPct?.let { " ${plus(it)}${Math.round(it)}%" } ?: ""
        val gain = r.gainNok?.let { g -> plus(g) + nok(g) + pctText }
        Text(
            (if (byWeight) r.weight?.let { pct(it) } else gain) ?: "-",
            style = Type.caption.merge(tnum),
            color = if (byWeight) av.fgMuted else signedColor(r.gainNok)
        )
    }
}

private fun LazyListScope.transactions(data: FinanceData, f: TxnFilter, limit: Int, onFilter: (TxnFilter) -> Unit, onMore: () -> Unit) {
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
                Text("${rows.size} of ${data.txns.size}", style = Type.caption.merge(tnum), color = av.fgMuted)
                Button("Clear", { onFilter(TxnFilter()) }, size = ButtonSize.Sm)
            }
        }
    }
    if (rows.isEmpty()) {
        item(
            key = "txns-none"
        ) { Hint(if (data.txns.isEmpty()) "No transactions" else "No transactions match") }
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
                    Text(money(t.amount, t.currency), style = Type.subheadline.merge(tnum), color = av.fg)
                    t.amountNok?.takeIf { t.currency != "NOK" }?.let {
                        Text(nok(it), style = Type.caption.merge(tnum), color = signedColor(it))
                    }
                }
            },
        )
    }
    if (rows.size > limit) {
        item(key = "txns-more") {
            Box(Modifier.fillMaxWidth().padding(bottom = Tokens.sp8), contentAlignment = Alignment.Center) {
                Button(
                    "Show ${minOf(TXN_PAGE, rows.size - limit)} more of ${rows.size - limit}",
                    onMore,
                    size = ButtonSize.Sm
                )
            }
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
    item(key = "df-h") {
        Column {
            SectionHeader("Dividends and fees")
            if (df.note.isNotEmpty()) Hint(df.note)
        }
    }
    lazyGroup(df.years, { "year:${it.year}" }) { y ->
        ListRow(
            y.year,
            "Tax ${nok(y.taxNok)} · Fees ${nok(y.feesNok)}",
            fitState = true,
            menu = factsMenu("Interest ${nok(y.interestNok)}"),
            state = { Text(nok(y.dividendsNok), style = Type.subheadline.merge(tnum), color = av.fg) }
        )
    }
    if (df.byInstrument.isEmpty()) return
    item(key = "df-inst-h") { SectionHeader("Dividends per holding", df.byInstrument.size.toString()) }
    lazyGroup(df.byInstrument, { "div:${it.symbol.ifEmpty { it.name }}" }) { d ->
        ListRow(
            d.name.ifEmpty { d.symbol },
            "${d.count} ${if (d.count == 1) "payment" else "payments"} · last ${d.lastDate}",
            fitState = true,
            menu = factsMenu(d.symbol.takeIf { d.name.isNotEmpty() }),
            state = { Text(nok(d.dividendsNok), style = Type.subheadline.merge(tnum), color = av.fg) }
        )
    }
}

private val PORTFOLIO_PAGES = mapOf(
    "accounts" to "Accounts",
    "holdings" to "Holdings",
    "transactions" to "Transactions",
    "dividends" to "Dividends and fees",
)

// Under the overview: one row per page, each with one muted fact.
@Composable
private fun PortfolioRows(data: FinanceData, mine: Boolean, onPage: (String) -> Unit) {
    Column {
        SettingsRow(
            "Accounts",
            hint = accountsHint(data),
            onClick = { onPage("accounts") }
        )
        if (mine) {
            SettingsRow("Holdings", hint = "${holdingRows(data).size} holdings", onClick = { onPage("holdings") })
            SettingsRow("Transactions", hint = "${data.txns.size} transactions", onClick = { onPage("transactions") })
            val years = dividendsAndFees(data).years.size
            if (years > 0) {
                SettingsRow(
                    "Dividends and fees",
                    hint = if (years == 1) "1 year" else "$years years",
                    onClick = { onPage("dividends") }
                )
            }
        }
    }
}

private fun accountsHint(data: FinanceData): String {
    val n = data.accounts.size
    val failed = data.accounts.count { it.lastError != null }
    return listOfNotNull(
        if (n == 1) "1 account" else "$n accounts",
        if (failed > 0) "$failed sync failed" else null
    ).joinToString(" · ")
}
