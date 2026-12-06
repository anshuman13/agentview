package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.KeyValueTone
import no.pradhan.agentview.nativeapp.ui.ShareSlice
import no.pradhan.agentview.nativeapp.ui.StatTone
import java.time.LocalDate

private const val HUNDRED = 100
private const val MINUTE_MS = 60_000L
private const val MINUTES_PER_HOUR = 60
private const val MINUTES_PER_DAY = 1440
private const val YEAR_CHARS = 4
private const val DAYS_1M = 30L
private const val DAYS_1Y = 365L
private const val MAX_EXACT_WHOLE = 1e15
private const val QTY_SCALE = 10_000
private const val QTY_SCALE_D = 10_000.0

// shared/finance/finance.ts: the Interactive Brokers portfolio the mini keeps in ~/.agentview/finance. Parsing runs on
// the server, so only the view logic is mirrored here.
// Finance views in control order; the first is the default (web FINANCE_VIEWS).
val FINANCE_VIEWS = listOf("markets", "portfolio", "watchlist", "personal")
val FINANCE_VIEW_LABEL = mapOf(
    "markets" to "Markets",
    "portfolio" to "Portfolio",
    "watchlist" to "Watchlist",
    "personal" to "My finances"
)
val TXN_TYPES = listOf("buy", "sell", "dividend", "fee", "interest", "deposit", "withdrawal", "tax", "other")

@Serializable
data class SyncError(val message: String, val at: Long = 0)

@Serializable
data class Account(
    val id: String,
    val name: String = "",
    val baseCurrency: String = "",
    val updatedAt: Long = 0,
    val source: String = "",
    val lastError: SyncError? = null,
)

@Serializable
data class Holding(
    val accountId: String,
    val symbol: String = "",
    val name: String = "",
    val currency: String = "",
    val quantity: Double = 0.0,
    val costLocal: Double = 0.0,
    val valueLocal: Double = 0.0,
    val valueNok: Double? = null,
    val day: String = "",
    val conid: Long? = null,
)

@Serializable
data class Txn(
    val key: String = "",
    val accountId: String,
    val date: String,
    val type: String = "other",
    val symbol: String = "",
    val name: String = "",
    val quantity: Double = 0.0,
    val price: Double = 0.0,
    val amount: Double = 0.0,
    val fee: Double = 0.0,
    val currency: String = "",
    val amountNok: Double? = null,
    val source: String = "",
)

@Serializable
data class Snapshot(val accountId: String, val day: String, val valueNok: Double, val twr: Double? = null)

// GET /api/finance: the data plus whether a sync runs.
@Serializable
data class FinanceData(
    val accounts: List<Account> = emptyList(),
    val holdings: List<Holding> = emptyList(),
    val txns: List<Txn> = emptyList(),
    val snapshots: List<Snapshot> = emptyList(),
    val syncing: Boolean = false,
)

fun parseFinance(body: String): FinanceData = protocolJson.decodeFromString(FinanceData.serializer(), body)

// Each account's holdings from its latest day.
private fun currentHoldings(data: FinanceData): List<Holding> {
    val last = mutableMapOf<String, String>()
    data.holdings.forEach { if ((last[it.accountId] ?: "") < it.day) last[it.accountId] = it.day }
    return data.holdings.filter { last[it.accountId] == it.day }
}

// For a held symbol with no buy in the transactions: the earliest synced transaction date (the holding's day when there
// are none).
// Null when not held or a buy is there. Mirrors tradeGap in shared/finance/finance.ts.
fun tradeGap(data: FinanceData, symbol: String): String? {
    val held = currentHoldings(data).find { it.symbol == symbol && it.quantity != 0.0 } ?: return null
    if (data.txns.any { it.type == "buy" && it.symbol == symbol }) return null
    return data.txns.minOfOrNull { it.date } ?: held.day
}

@Serializable
data class Share(val key: String, val label: String, val valueNok: Double, val share: Double)

fun List<Share>.slices() = map { ShareSlice(it.key, it.label, it.valueNok, it.share) }
data class Summary(
    val totalNok: Double,
    val byAccount: List<Share>,
    val byCurrency: List<Share>,
    val missingNok: Int,
    val note: String
)

private fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

// Total NOK value of the current holdings, split per account and per currency (largest first); holdings without a NOK
// value are counted in note.
fun summary(data: FinanceData): Summary {
    val held = currentHoldings(data)
    val valued = held.filter { it.valueNok != null }
    val total = valued.sumOf { it.valueNok!! }
    fun split(keyOf: (Holding) -> String, labelOf: (String) -> String): List<Share> {
        val sums = linkedMapOf<String, Double>()
        valued.forEach { sums[keyOf(it)] = (sums[keyOf(it)] ?: 0.0) + it.valueNok!! }
        return sums.map { (k, v) -> Share(k, labelOf(k), v, if (total != 0.0) v / total else 0.0) }.sortedByDescending {
            it.valueNok
        }
    }
    val names = data.accounts.associate { it.id to it.name }
    val missing = held.size - valued.size
    return Summary(
        total,
        split({
            it.accountId
        }, {
            names[it] ?: it
        }),
        split(
            { it.currency },
            { it }
        ),
        missing,
        if (missing > 0) "${plural(missing, "holding")} without NOK value" else ""
    )
}

val HOLDING_SORTS = listOf("value", "gain", "weight")

data class HoldingRow(
    val accountId: String,
    val symbol: String,
    val name: String,
    val currency: String,
    val quantity: Double,
    val valueLocal: Double,
    val costNok: Double?,
    val valueNok: Double?,
    val gainNok: Double?,
    val gainPct: Double?,
    val weight: Double?,
)

// One row per account and instrument, sorted descending by value (also for weight) or gain; rows without the figure go
// last.
fun holdingRows(data: FinanceData, sort: String = "value"): List<HoldingRow> {
    val total = summary(data).totalNok
    val rows = currentHoldings(data).map { h ->
        val rate = if (h.valueNok != null && h.valueLocal != 0.0) h.valueNok / h.valueLocal else null
        val costNok = rate?.let { h.costLocal * it }
        val gainNok = if (costNok == null || h.valueNok == null || h.costLocal == 0.0) null else h.valueNok - costNok
        HoldingRow(
            h.accountId, h.symbol, h.name, h.currency, h.quantity, h.valueLocal, costNok, h.valueNok, gainNok,
            if (gainNok == null || costNok == null || costNok == 0.0) null else gainNok / Math.abs(costNok) * HUNDRED,
            if (h.valueNok == null || total == 0.0) null else h.valueNok / total,
        )
    }
    fun by(r: HoldingRow) = if (sort == "gain") r.gainNok else r.valueNok
    return rows.sortedWith(compareByDescending<HoldingRow, Double?>(nullsFirst()) { by(it) }.thenBy { it.name })
}

const val IB_NOT_CONNECTED = "IB connector not connected"

fun syncErrorHint(message: String) = if (message == IB_NOT_CONNECTED) "Sign in to the IB connector in claude.ai" else ""

data class Staleness(val text: String, val stale: Boolean)

private const val STALE_MS = 3 * 86_400_000L

// "Updated 2 h ago" for an account, stale when the last update is over 3 days old.
fun staleness(updatedAt: Long, now: Long): Staleness {
    if (updatedAt == 0L) return Staleness("Never updated", true)
    val min = maxOf(0L, Math.floorDiv(now - updatedAt, MINUTE_MS))
    val ago = when {
        min < 1 -> "just now"
        min < MINUTES_PER_HOUR -> "$min min ago"
        min < MINUTES_PER_DAY -> "${min / MINUTES_PER_HOUR} h ago"
        else -> "${min / MINUTES_PER_DAY} d ago"
    }
    return Staleness("Updated $ago", now - updatedAt > STALE_MS)
}

data class TxnFilter(
    val account: String = "",
    val type: String = "",
    val text: String = "",
    val from: String = "",
    val to: String = ""
)

// Transactions matching every set filter field, newest first; text matches symbol or name, from and to are inclusive.
fun filterTxns(txns: List<Txn>, f: TxnFilter = TxnFilter()): List<Txn> {
    val text = f.text.trim().lowercase()
    return txns.filter { t ->
        (f.account.isEmpty() || t.accountId == f.account) && (f.type.isEmpty() || t.type == f.type) &&
            (f.from.isEmpty() || t.date >= f.from) && (f.to.isEmpty() || t.date <= f.to) &&
            (text.isEmpty() || t.symbol.lowercase().contains(text) || t.name.lowercase().contains(text))
    }.sortedWith(compareByDescending<Txn> { it.date }.thenBy { it.key })
}

private fun nokRate(t: Txn): Double? = when {
    t.currency == "NOK" -> 1.0
    t.amountNok != null && t.amount != 0.0 -> t.amountNok / t.amount
    else -> null
}

data class YearTotals(
    val year: String,
    val dividendsNok: Double = 0.0,
    val taxNok: Double = 0.0,
    val feesNok: Double = 0.0,
    val interestNok: Double = 0.0
)
data class InstrumentDividends(
    val symbol: String,
    val name: String,
    val dividendsNok: Double,
    val count: Int,
    val lastDate: String
)
data class DividendsAndFees(
    val years: List<YearTotals>,
    val byInstrument: List<InstrumentDividends>,
    val missingNok: Int,
    val note: String
)

// Per year (newest first): dividends and interest received, tax and fees (fee rows plus trade commissions) paid.
// Dividends per instrument, largest first.
fun dividendsAndFees(data: FinanceData): DividendsAndFees {
    val years = linkedMapOf<String, YearTotals>()
    val inst = linkedMapOf<String, InstrumentDividends>()
    var missing = 0
    for (t in data.txns) {
        if (t.type !in listOf("dividend", "tax", "fee", "interest") && t.fee <= 0) continue
        val rate = nokRate(t)
        if (rate == null) {
            missing++
            continue
        }
        val year = t.date.take(YEAR_CHARS)
        var y = years[year] ?: YearTotals(year)
        val nok = t.amount * rate
        when (t.type) {
            "dividend" -> {
                y = y.copy(dividendsNok = y.dividendsNok + nok)
                val k = t.symbol.ifEmpty { t.name }
                val d = inst[k] ?: InstrumentDividends(t.symbol, t.name, 0.0, 0, "")
                val total = d.dividendsNok + nok
                inst[k] = d.copy(dividendsNok = total, count = d.count + 1, lastDate = maxOf(t.date, d.lastDate))
            }
            "interest" -> y = y.copy(interestNok = y.interestNok + nok)
            "tax" -> y = y.copy(taxNok = y.taxNok - nok)
            "fee" -> y = y.copy(feesNok = y.feesNok - nok)
        }
        years[year] = y.copy(feesNok = y.feesNok + t.fee * rate)
    }
    return DividendsAndFees(
        years.values.sortedByDescending { it.year },
        inst.values.sortedWith(compareByDescending<InstrumentDividends> { it.dividendsNok }.thenBy { it.name }),
        missing,
        if (missing > 0) "${plural(missing, "row")} without NOK value" else "",
    )
}

val SERIES_RANGES = listOf("1M", "1Y", "All")
private val RANGE_DAYS = mapOf("1M" to DAYS_1M, "1Y" to DAYS_1Y, "All" to 0L)

data class SeriesPoint(val day: String, val valueNok: Double)

// Total NOK value per snapshot day, oldest first, each account carried forward; 1M and 1Y start with a carried point on
// the cutoff day.
fun valueSeries(snapshots: List<Snapshot>, range: String, today: String): List<SeriesPoint> {
    val n = RANGE_DAYS[range] ?: 0L
    val from = if (n > 0) LocalDate.parse(today).minusDays(n).toString() else ""
    val days = snapshots.map { it.day }.toSortedSet()
    if (from.isNotEmpty() && days.isNotEmpty() && days.first() < from) days += from
    val sorted = snapshots.sortedBy { it.day }
    val latest = linkedMapOf<String, Double>()
    val points = mutableListOf<SeriesPoint>()
    var i = 0
    for (day in days) {
        while (i < sorted.size && sorted[i].day <= day) {
            latest[sorted[i].accountId] = sorted[i].valueNok
            i++
        }
        if (day >= from && day <= today) points += SeriesPoint(day, latest.values.sum())
    }
    return points
}

// Numbers as JS prints them: whole numbers without a decimal point.
private fun jsNum(
    n: Double
): String = if (n == Math.floor(n) && Math.abs(n) < MAX_EXACT_WHOLE) n.toLong().toString() else n.toString()
private fun nok(n: Double) = "${Math.round(n)} NOK"
private fun pct(share: Double) = "${Math.round(share * HUNDRED)}%"
private fun qty(n: Double) = jsNum(Math.round(n * QTY_SCALE) / QTY_SCALE_D)

fun holdingLine(r: HoldingRow): String {
    val named = if (r.symbol.isNotEmpty() && r.name.isNotEmpty()) " ${r.name}" else ""
    val head = "- ${r.accountId} ${r.symbol.ifEmpty { r.name }}$named: ${qty(r.quantity)}"
    if (r.valueNok == null) return "$head, ${qty(r.valueLocal)} ${r.currency} (no NOK value)"
    val gain = if (r.gainNok == null) {
        ""
    } else {
        ", gain ${nok(
            r.gainNok
        )}${if (r.gainPct == null) "" else " (${Math.round(r.gainPct)}%)"}"
    }
    return "$head, ${nok(
        r.valueNok
    )} (${pct(r.weight ?: 0.0)}), ${r.currency}${if (r.costNok == null) "" else ", cost ${nok(r.costNok)}"}$gain"
}

// The portfolio as plain text for Claude, the same as financeText on the server.
fun financeText(data: FinanceData, now: Long): String {
    if (data.accounts.isEmpty()) return "No finance data yet."
    val s = summary(data)
    val share = s.byAccount.associateBy { it.key }
    val lines = mutableListOf(
        "Total: ${nok(s.totalNok)}${if (s.note.isNotEmpty()) " (${s.note})" else ""}",
        "Accounts:"
    )
    for (a in data.accounts) {
        val v = share[a.id]
        val name = if (a.name == a.id) a.id else "${a.name} [${a.id}]"
        val err = a.lastError?.let { "; last sync failed: ${it.message}" } ?: ""
        val held = if (v != null) "${nok(v.valueNok)}, ${pct(v.share)}" else "no holdings"
        lines += "- $name: $held; ${staleness(a.updatedAt, now).text} from ${a.source}$err"
    }
    if (s.byCurrency.isNotEmpty()) {
        val split = s.byCurrency.joinToString(", ") { "${it.label} ${nok(it.valueNok)} ${pct(it.share)}" }
        lines += "By currency: $split"
    }
    val rows = holdingRows(data)
    if (rows.isNotEmpty()) {
        lines += "Holdings:"
        rows.forEach { lines += holdingLine(it) }
    }
    val df = dividendsAndFees(data)
    if (df.years.isNotEmpty()) {
        lines += "Dividends and fees per year${if (df.note.isNotEmpty()) " (${df.note})" else ""}:"
        df.years.forEach {
            lines += "- ${it.year}: dividends ${nok(it.dividendsNok)}, tax ${nok(it.taxNok)}, " +
                "fees ${nok(it.feesNok)}, interest ${nok(it.interestNok)}"
        }
    }
    if (data.txns.isNotEmpty()) {
        val dates = data.txns.map { it.date }.sorted()
        lines += "Transactions: ${data.txns.size}, ${dates.first()} to ${dates.last()}"
    }
    return lines.joinToString("\n")
}

// The Ask Claude prompt with the portfolio hidden, the same text as web's MARKETS_ASK.
val MARKETS_ASK = listOf(
    "Give me a short read of world markets today. Check with mcp__agentview__finance (action markets), the IB " +
        "connector's research tools and web search rather than guess.",
    "1. What moved: the regions, indexes and biggest companies with the largest moves, and why.",
    "2. Macro: what rates, oil, gold, bitcoin, the dollar and VIX say about risk.",
    "3. What to watch next: earnings, central banks and data due this week.",
    "Leave my portfolio out: do not look up or mention my holdings, values or trades.",
    "Do not place, draft or change any order, alert or watchlist.",
)

// The Ask Claude prompt, the same text as web's financeAsk; hidden, the markets prompt.
fun financeAsk(data: FinanceData, now: Long, hidden: Boolean = false): String = if (hidden) {
    MARKETS_ASK.joinToString(
        "\n"
    )
} else {
    listOf(
        "Research my portfolio and give me a short, practical read. Check with the IB connector's research tools and " +
            "web search rather than guess, and use mcp__agentview__finance for my holdings and transactions.",
        "1. Concentration: the largest positions and accounts, and how much of the total the top five hold.",
        "2. Currency exposure: the split per currency and what it means for an investor who spends NOK.",
        "3. Fees: what I paid per year in commissions and fees, and where they could be lower.",
        "4. Dividend history per year and per instrument, and dividends coming up on what I hold.",
        "5. Earnings and news on the largest positions: upcoming earnings dates and recent news that matters.",
        "If history is missing (old dividends, fees or trades), say which IB activity statement to upload, or add " +
            "rows you can read with mcp__agentview__finance.",
        "Do not place, draft or change any order, alert or watchlist; leave every trade decision to me.",
        "",
        financeText(data, now),
    ).joinToString("\n")
}

// The value line's color for the selected period, the same as web's lineTone: "ok", "err" or "accent".
fun lineTone(change: Double): String = when {
    change > 0 -> "ok"
    change < 0 -> "err"
    else -> "accent"
}

// The gain or loss tone of a signed number for KeyValueList and StatTile; zero and missing stay plain.
fun kvTone(n: Double?): KeyValueTone? = when {
    n == null || n == 0.0 -> null
    n > 0 -> KeyValueTone.Gain
    else -> KeyValueTone.Loss
}

fun statTone(n: Double?): StatTone? = when (kvTone(n)) {
    KeyValueTone.Gain -> StatTone.Gain
    KeyValueTone.Loss -> StatTone.Loss
    else -> null
}
