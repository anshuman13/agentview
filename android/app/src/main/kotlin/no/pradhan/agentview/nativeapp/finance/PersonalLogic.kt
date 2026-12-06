package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.pow

private const val MIN_YEAR = 1900
private const val DAYS_1Y = 365L
private const val YEAR_CHARS = 4
private const val TENTHS = 10
private const val TENTHS_D = 10.0
private const val HUNDRED = 100
private const val MONTHS_PER_YEAR = 12
private const val RECENT_PAYSLIPS = 3

// shared/finance/personal.ts: the personal money snapshot (payslips, cash, mortgage, budget, pension, net worth) the
// server keeps in
// ~/.agentview/finance/personal.json. Amounts are NOK; missing values are null.

@Serializable
data class Extra(val label: String = "", val amount: Double? = null)

@Serializable
data class Payslip(
    val month: String = "",
    val payDate: String? = null,
    val gross: Double? = null,
    val tax: Double? = null,
    val net: Double? = null,
    val base: Double? = null,
    val extras: List<Extra> = emptyList(),
    val source: String = "",
    val edited: Boolean = false,
)

@Serializable
data class AnnualStatement(
    val year: Int,
    val base: Double? = null,
    val holidayPay: Double? = null,
    val overtime: Double? = null,
    val hourly: Double? = null,
    val tax: Double? = null,
    val source: String = "",
)

@Serializable
data class CashAccount(
    val id: String,
    val name: String = "",
    val bank: String = "",
    val balance: Double = 0.0,
    val asOf: String = ""
)

@Serializable
data class Mortgage(
    val propertyValue: Double? = null,
    val valueAsOf: String? = null,
    val balance: Double? = null,
    val ratePct: Double? = null,
    val termYears: Double? = null,
    val asOf: String? = null,
)

@Serializable
data class BudgetLine(val id: String, val name: String = "", val amount: Double = 0.0)

// income null: use the default from the last payslips.
@Serializable
data class Budget(val income: Double? = null, val lines: List<BudgetLine> = emptyList())

@Serializable
data class Pension(val ratePct: Double? = null, val balance: Double? = null, val asOf: String? = null)

@Serializable
data class NetWorthSnapshot(
    val day: String,
    val cash: Double,
    val investments: Double,
    val equity: Double,
    val pension: Double,
    val total: Double
)

@Serializable
data class PersonalData(
    val payslips: List<Payslip> = emptyList(),
    val annual: List<AnnualStatement> = emptyList(),
    val cash: List<CashAccount> = emptyList(),
    val mortgage: Mortgage = Mortgage(),
    val budget: Budget = Budget(),
    val pension: Pension = Pension(),
    val snapshots: List<NetWorthSnapshot> = emptyList(),
)

private val NOK_SPACES = Regex("[\\s\\u00a0\\u202f\\u2009]+")
private val NOK_SHAPE = Regex("^-?\\d{1,3}([ .]\\d{3})*(,\\d+)?$|^-?\\d+(,\\d+)?$")

// Norwegian amounts: "1 234,56", "-1 234,56", "1.234,56", "1234", with normal, non-breaking or thin spaces and a
// Unicode minus. Null when the text is not one amount.
fun parseNok(text: String?): Double? {
    var t = (text ?: "").replace(NOK_SPACES, " ").trim().replace(Regex("^[\\u2212\\u2013]"), "-")
    if (t.endsWith("-") && !t.startsWith("-")) t = "-" + t.dropLast(1).trim()
    if (!NOK_SHAPE.matches(t)) return null
    return t.replace(Regex("[ .]"), "").replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() }
}

const val NOT_PAYSLIP = "Not an SD Worx payslip"

private val AMOUNT = Regex("-?\\d{1,3}(?: \\d{3})*,\\d{2}")
private fun amounts(line: String?): List<Double> = if (line == null) {
    emptyList()
} else {
    AMOUNT.findAll(
        line
    ).map { parseNok(it.value)!! }.toList()
}
private fun baseName(file: String) = file.split('/', '\\').last()

// SD Worx payslip text, one PDF text item per line. See parsePayslip in shared/finance/personal.ts for where each
// amount is read.
fun parsePayslip(text: String, file: String): Payslip? {
    val lines = text.split("\n").map { it.trim() }
    val bruto = lines.find { it.startsWith("Bruto ") }
    val netLine = lines.find { it.startsWith("Netto utbetalt") }
    if (bruto == null || netLine == null) return null
    val name = baseName(file)
    val period = lines.getOrNull(lines.indexOf("Periode") + 1)?.let { Regex("^(\\d{1,2})/(\\d{4})$").find(it) }
    val month = Regex("^(\\d{4}-\\d{2})\\.").find(name)?.groupValues?.get(1)
        ?: period?.let { "${it.groupValues[2]}-${it.groupValues[1].padStart(2, '0')}" }
        ?: return null
    val date = lines.find { Regex("^\\d{1,2}\\.\\d{1,2}\\.\\d{4}$").matches(it) }
    val taxAt = lines.lastIndexOf("Forskuddstrekk")
    val taxLines = if (taxAt < 0) emptyList() else lines.drop(taxAt + 1).filter { amounts(it).isNotEmpty() }
    val tax = if (taxLines.size > 1) amounts(taxLines[1])[0] else null
    val tab = lines.indexOfFirst { it.startsWith("Tab.") }
    val trekk = lines.indexOfFirst { it.startsWith("Tab. -") }
    val holidayMonth = lines.any { Regex("^Lønn .* - Feriepenger$").matches(it) } && trekk >= 0
    val brutoAt = lines.indexOf(bruto)
    val holiday = if (holidayMonth && trekk + 1 < brutoAt) {
        lines.subList(
            trekk + 1,
            brutoAt
        ).flatMap { amounts(it) }.find { it > 0 }
    } else {
        null
    }
    val netAfter = netLine.split("hittil i år").getOrNull(1)
    return Payslip(
        month = month,
        payDate = date?.split(".")?.reversed()?.joinToString("-") { it.padStart(2, '0') },
        gross = amounts(bruto).firstOrNull(),
        tax = tax?.let { abs(it) },
        net = amounts(netAfter).firstOrNull(),
        base = if (tab < 0) null else amounts(lines.getOrNull(tab + 1)).firstOrNull(),
        extras = if (holidayMonth) listOf(Extra("Holiday pay", holiday)) else emptyList(),
        source = name,
    )
}

// "Fastlønn 600 000 Ja" or "Overtidsgodtgjørelse 4 000 12 Ja": the amount is whole kroner in groups of three, any
// group after it is the count column.
private fun annualAmount(lines: List<String>, label: Regex): Double? {
    for (line in lines) {
        val m = label.find(line) ?: continue
        val amount = Regex("^-?\\d{1,3}(?: \\d{3})*(?=\\s|$)").find(line.substring(m.value.length).trim())
        if (amount != null) return parseNok(amount.value)
    }
    return null
}

fun parseAnnual(text: String, file: String): AnnualStatement? {
    val lines = text.split("\n").map { it.trim() }
    val head = lines.indexOf("Sammenstilling inntekt for")
    if (head < 0) return null
    val name = baseName(file)
    val yearText = Regex("^annual-(\\d{4})\\.").find(name)?.groupValues?.get(1) ?: lines.getOrNull(head + 1)
    val year = yearText?.toIntOrNull()?.takeIf { it >= MIN_YEAR } ?: return null
    return AnnualStatement(
        year = year,
        base = annualAmount(lines, Regex("^Fastlønn\\b")),
        holidayPay = annualAmount(lines, Regex("^Feriepenger\\b")),
        overtime = annualAmount(lines, Regex("^Overtidsgodtgjørelse\\b")),
        hourly = annualAmount(lines, Regex("^Timelønn\\b")),
        tax = annualAmount(lines, Regex("^(Ordinært forskuddstrekk|Forskuddstrekk)\\b")),
        source = name,
    )
}

@Serializable
data class PayslipMerge(val payslips: List<Payslip>, val added: Int, val replaced: Int, val skipped: Int)

// A re-imported month replaces the stored one unless that was edited by hand. Result is sorted by month, oldest first.
fun mergePayslips(stored: List<Payslip>, incoming: List<Payslip>): PayslipMerge {
    val byMonth = LinkedHashMap<String, Payslip>()
    stored.forEach { byMonth[it.month] = it }
    var added = 0
    var replaced = 0
    var skipped = 0
    for (p in incoming) {
        val old = byMonth[p.month]
        if (old?.edited == true) {
            skipped++
            continue
        }
        if (old != null) replaced++ else added++
        byMonth[p.month] = p
    }
    return PayslipMerge(byMonth.values.sortedBy { it.month }, added, replaced, skipped)
}

// GET /api/finance/personal: the data and the portfolio total in NOK, null when unknown.
@Serializable
data class PersonalPage(val data: PersonalData = PersonalData(), val investments: Double? = null)

fun parsePersonal(body: String): PersonalPage = protocolJson.decodeFromString(PersonalPage.serializer(), body)

// The last count months, oldest first.
fun recentPayslips(payslips: List<Payslip>, count: Int = 12): List<Payslip> = payslips.sortedBy { it.month }.takeLast(
    count
)

val WORTH_RANGES = listOf("1Y", "All")

// Net worth snapshots up to today, oldest first; 1Y keeps the last 365 days.
fun worthSeries(snapshots: List<NetWorthSnapshot>, range: String, today: String): List<NetWorthSnapshot> {
    val from = if (range == "1Y") LocalDate.parse(today).minusDays(DAYS_1Y).toString() else ""
    return snapshots.filter { it.day >= from && it.day <= today }.sortedBy { it.day }
}

@Serializable
data class IncomeTotal(
    val year: Int,
    val gross: Double?,
    val tax: Double?,
    val net: Double?,
    val months: Int,
    val fromPayslips: Boolean
)

@Serializable
data class IncomeTotals(val ytd: IncomeTotal, val years: List<IncomeTotal>)

private fun sumKnown(values: List<Double?>): Double? = values.filterNotNull().takeIf { it.isNotEmpty() }?.sum()

private fun monthsTotal(year: Int, slips: List<Payslip>) =
    IncomeTotal(
        year,
        sumKnown(slips.map { it.gross }),
        sumKnown(slips.map { it.tax }),
        sumKnown(slips.map { it.net }),
        slips.size,
        true
    )

// ytd sums this year's payslips. Each year in years comes from its annual statement when there is one (gross is the sum
// of its pay lines, tax its tax line, net still the payslips' sum), else from the months. years is newest first.
fun incomeTotals(data: PersonalData, year: Int): IncomeTotals {
    fun slipsOf(y: Int) = data.payslips.filter { it.month.startsWith("$y-") }
    val slipYears = data.payslips.mapNotNull { it.month.take(YEAR_CHARS).toIntOrNull() }
    val all = (slipYears + data.annual.map { it.year }).toSet()
    val years = all.sortedDescending().map { y ->
        val months = monthsTotal(y, slipsOf(y))
        val a = data.annual.find { it.year == y } ?: return@map months
        months.copy(
            gross = sumKnown(listOf(a.base, a.holidayPay, a.overtime, a.hourly)),
            tax = a.tax ?: months.tax,
            fromPayslips = false
        )
    }
    return IncomeTotals(monthsTotal(year, slipsOf(year)), years)
}

private fun round0(n: Double) = Math.round(n).toDouble()
private fun round1(n: Double) = Math.round(n * TENTHS) / TENTHS_D

@Serializable
data class MortgageSplit(
    val payment: Double?,
    val interest: Double?,
    val principal: Double?,
    val ltvPct: Double?,
    val equity: Double?
)

// Monthly annuity payment on the balance over the remaining term, this month's interest (balance x rate / 12) and the
// principal part, in whole kroner. Loan to value is a percent with one decimal.
fun mortgageSplit(m: Mortgage): MortgageSplit {
    val balance = m.balance
    val rate = m.ratePct
    val term = m.termYears
    val value = m.propertyValue
    val interest = if (balance != null && rate != null) balance * rate / HUNDRED / MONTHS_PER_YEAR else null
    val payment = if (balance != null && rate != null && term != null && term > 0) {
        val r = rate / HUNDRED / MONTHS_PER_YEAR
        val n = term * MONTHS_PER_YEAR
        if (r == 0.0) balance / n else balance * r / (1 - (1 + r).pow(-n))
    } else {
        null
    }
    return MortgageSplit(
        payment = payment?.let { round0(it) },
        interest = interest?.let { round0(it) },
        principal = if (payment == null || interest == null) null else round0(payment) - round0(interest),
        ltvPct = if (balance != null && value != null && value != 0.0) round1(balance / value * HUNDRED) else null,
        equity = if (balance != null && value != null) value - balance else null,
    )
}

private fun hasHolidayPay(p: Payslip) = p.extras.any { it.label == "Holiday pay" }

@Serializable
data class BudgetSummary(
    val defaultIncome: Double?,
    val income: Double?,
    val lines: List<BudgetLine>,
    val outgoings: Double,
    val surplus: Double?,
    val savingsRatePct: Double?,
)

const val MORTGAGE_LINE_ID = "mortgage"

// Income is the stored figure, else the average net of the last three payslips without holiday pay. lines are the
// stored lines plus a computed Mortgage line when the payment is known.
fun budgetSummary(data: PersonalData): BudgetSummary {
    val recent = data.payslips.sortedByDescending { it.month }
        .filter { !hasHolidayPay(it) && it.net != null }
        .take(RECENT_PAYSLIPS)
    val defaultIncome = if (recent.isEmpty()) null else round0(recent.sumOf { it.net!! } / recent.size)
    val income = data.budget.income ?: defaultIncome
    val payment = mortgageSplit(data.mortgage).payment
    val lines = if (payment == null) {
        data.budget.lines
    } else {
        data.budget.lines + BudgetLine(MORTGAGE_LINE_ID, "Mortgage", payment)
    }
    val outgoings = lines.sumOf { it.amount }
    val surplus = income?.let { it - outgoings }
    val rate = if (surplus != null && income != null && income != 0.0) round1(surplus / income * HUNDRED) else null
    return BudgetSummary(defaultIncome, income, lines, outgoings, surplus, rate)
}

@Serializable
data class CashSummary(val total: Double, val outgoings: Double, val monthsCovered: Double?)

// Months covered is total cash over monthly outgoings including the mortgage payment, one decimal; null with none.
fun cashSummary(data: PersonalData): CashSummary {
    val total = data.cash.sumOf { it.balance }
    val outgoings = budgetSummary(data).outgoings
    return CashSummary(total, outgoings, if (outgoings > 0) round1(total / outgoings) else null)
}

@Serializable
data class NetWorth(
    val cash: Double,
    val investments: Double,
    val equity: Double,
    val pension: Double,
    val total: Double
)

// Cash plus investments (the portfolio total in NOK) plus home equity plus pension. A missing part counts as 0.
fun netWorth(data: PersonalData, investments: Double?): NetWorth {
    val cash = data.cash.sumOf { it.balance }
    val equity = mortgageSplit(data.mortgage).equity ?: 0.0
    val pension = data.pension.balance ?: 0.0
    val inv = investments ?: 0.0
    return NetWorth(cash, inv, equity, pension, cash + inv + equity + pension)
}

// At most one snapshot per day: a later one replaces that day's. Sorted oldest first.
fun addSnapshot(data: PersonalData, day: String, v: NetWorth): PersonalData = data.copy(
    snapshots = (
        data.snapshots.filter {
            it.day != day
        } + NetWorthSnapshot(day, v.cash, v.investments, v.equity, v.pension, v.total)
        ).sortedBy { it.day },
)

// One of data or error.
data class ChangeResult(val data: PersonalData? = null, val error: String? = null)

private val DAY = Regex("^\\d{4}-\\d{2}-\\d{2}$")

private fun numOf(e: JsonElement?): Double? = (e as? JsonPrimitive)?.takeIf {
    !it.isString
}?.doubleOrNull?.takeIf { it.isFinite() }
private fun strOf(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun truthy(e: JsonElement?): Boolean = when (e) {
    null, JsonNull -> false
    is JsonPrimitive -> if (e.isString) {
        e.content.isNotEmpty()
    } else {
        e.booleanOrNull ?: (
            e.doubleOrNull.let {
                it != null && it != 0.0 && !it.isNaN()
            }
            )
    }
    else -> true
}

private fun badNumber(obj: JsonObject, keys: List<String>, nullable: Boolean): String? {
    for (k in keys) {
        val v = obj[k] ?: continue
        if (if (v is JsonNull) !nullable else numOf(v) == null) return "$k must be a number"
    }
    return null
}

private fun badDay(obj: JsonObject, keys: List<String>): String? {
    for (k in keys) {
        val v = obj[k] ?: continue
        if (v !is JsonNull && strOf(v)?.let { DAY.matches(it) } != true) return "$k must be a date (YYYY-MM-DD)"
    }
    return null
}

private fun nextId(prefix: String, ids: List<String>): String {
    val nums = ids.mapNotNull { id ->
        val rest = id.drop(prefix.length).trim()
        val n = if (rest.isEmpty()) 0.0 else rest.toDoubleOrNull()
        n?.takeIf { it.isFinite() && it == Math.floor(it) }?.toLong()
    }
    return "$prefix${maxOf(0L, nums.maxOrNull() ?: 0L) + 1}"
}

private fun changeCash(data: PersonalData, c: JsonObject, today: String): ChangeResult {
    (badNumber(c, listOf("balance", "add"), false) ?: badDay(c, listOf("asOf")))?.let {
        return ChangeResult(
            error = it
        )
    }
    val id = strOf(c["id"])?.takeIf { it.isNotEmpty() }
    val name = strOf(c["name"])?.trim()?.takeIf { it.isNotEmpty() }
    val remove = truthy(c["remove"])
    val add = numOf(c["add"])
    val setBalance = numOf(c["balance"])
    val at = data.cash.indexOfFirst {
        if (id != null) it.id == id else name != null && it.name.lowercase() == name.lowercase()
    }
    if (at < 0 && (id != null || remove || add != null || setBalance == null || name == null)) {
        if (id == null && name == null) return ChangeResult(error = "Cash account needs a name")
        val list = data.cash.joinToString(", ") { it.name }.ifEmpty { "none" }
        return ChangeResult(
            error = "No cash account ${if (id != null) "with id $id" else "named $name"}. Accounts: $list"
        )
    }
    if (remove) return ChangeResult(data.copy(cash = data.cash.filterIndexed { i, _ -> i != at }))
    val old = if (at < 0) CashAccount(nextId("c", data.cash.map { it.id }), name!!, "", 0.0, today) else data.cash[at]
    val balance = if (add != null) old.balance + add else setBalance ?: old.balance
    val moved = balance != old.balance || at < 0
    val account = old.copy(
        name = if (id != null && name != null) name else old.name,
        bank = strOf(c["bank"])?.trim() ?: old.bank,
        balance = balance,
        asOf = strOf(c["asOf"]) ?: if (moved) today else old.asOf,
    )
    return ChangeResult(
        data.copy(
            cash = if (at < 0) data.cash + account else data.cash.mapIndexed { i, a -> if (i == at) account else a }
        )
    )
}

private fun changeBudget(data: PersonalData, c: JsonObject): ChangeResult {
    badNumber(c, listOf("income"), true)?.let { return ChangeResult(error = it) }
    var lines = data.budget.lines
    if (c.containsKey("lines")) {
        val given = c["lines"] as? JsonArray ?: return ChangeResult(error = "lines must be a list")
        val ids = mutableListOf<String>()
        val out = mutableListOf<BudgetLine>()
        for (e in given) {
            val l = e as? JsonObject
            val name = strOf(l?.get("name"))
            if (l == null || name == null || name.isBlank()) {
                return ChangeResult(
                    error = "Each budget line needs a name"
                )
            }
            val amount = numOf(l["amount"]) ?: return ChangeResult(error = "amount of $name must be a number")
            val lineId = strOf(l["id"])?.takeIf { it.isNotEmpty() }
            if (lineId == MORTGAGE_LINE_ID) continue
            val newId = if (lineId != null && lineId !in ids) {
                lineId
            } else {
                nextId(
                    "b",
                    data.budget.lines.map { it.id } + ids
                )
            }
            ids += newId
            out += BudgetLine(newId, name.trim(), amount)
        }
        lines = out
    }
    val income = if (c.containsKey("income")) numOf(c["income"]) else data.budget.income
    return ChangeResult(data.copy(budget = Budget(income, lines)))
}

private fun extraOf(e: JsonElement): Extra? {
    val o = e as? JsonObject ?: return null
    val label = strOf(o["label"])?.takeIf { it.isNotBlank() } ?: return null
    val amount = o["amount"] ?: return null
    if (amount is JsonNull) return Extra(label, null)
    return numOf(amount)?.let { Extra(label, it) }
}

private fun changePayslip(data: PersonalData, c: JsonObject): ChangeResult {
    val month = strOf(c["month"])
    if (month == null || !Regex("^\\d{4}-(0[1-9]|1[0-2])$").matches(month)) {
        return ChangeResult(
            error = "month must be YYYY-MM"
        )
    }
    (badNumber(c, listOf("gross", "tax", "net", "base"), true) ?: badDay(c, listOf("payDate")))?.let {
        return ChangeResult(
            error = it
        )
    }
    val extras = if (!c.containsKey("extras")) {
        null
    } else {
        val list = (c["extras"] as? JsonArray)?.map { extraOf(it) }
        if (list == null || list.any { it == null }) {
            return ChangeResult(
                error = "Each extra needs a label and a number or null"
            )
        }
        list.filterNotNull()
    }
    val old = data.payslips.find { it.month == month }
    if (truthy(c["remove"])) {
        return if (old != null) {
            ChangeResult(
                data.copy(payslips = data.payslips.filter { it !== old })
            )
        } else {
            ChangeResult(error = "No payslip for $month")
        }
    }
    fun num(k: String, was: Double?) = if (c.containsKey(k)) numOf(c[k]) else was
    val start = old ?: Payslip(month = month, source = "manual")
    val slip = start.copy(
        payDate = if (c.containsKey("payDate")) strOf(c["payDate"]) else start.payDate,
        gross = num("gross", start.gross),
        tax = num("tax", start.tax),
        net = num("net", start.net),
        base = num("base", start.base),
        extras = extras ?: start.extras,
        edited = true,
    )
    return ChangeResult(data.copy(payslips = mergePayslips(data.payslips.filter { it !== old }, listOf(slip)).payslips))
}

private fun badRate(c: JsonObject): String? = numOf(
    c["ratePct"]
)?.takeIf { it < 0 || it > HUNDRED }?.let { "ratePct must be between 0 and 100" }

// Validates one change (the same JSON object the server takes: kind cash, mortgage, budget, pension or payslip) and
// returns the new data, or an error message for the user. today (YYYY-MM-DD) dates a new or changed cash balance when
// the
// change gives no asOf. Fields left out stay as they are; null clears a mortgage, pension or payslip field.
fun applyChange(data: PersonalData, change: JsonObject, today: String): ChangeResult {
    fun num(k: String, was: Double?) = if (change.containsKey(k)) numOf(change[k]) else was
    fun day(k: String, was: String?) = if (change.containsKey(k)) strOf(change[k]) else was
    return when (val kind = change["kind"]?.let { (it as? JsonPrimitive)?.content ?: it.toString() }) {
        "cash" -> changeCash(data, change, today)
        "budget" -> changeBudget(data, change)
        "payslip" -> changePayslip(data, change)
        "mortgage" -> {
            (
                badNumber(change, listOf("propertyValue", "balance", "ratePct", "termYears"), true)
                    ?: badDay(change, listOf("valueAsOf", "asOf"))
                    ?: badRate(change)
                    ?: numOf(change["termYears"])?.takeIf { it < 0 }?.let { "termYears must not be negative" }
                )
                ?.let { return ChangeResult(error = it) }
            val m = data.mortgage
            ChangeResult(
                data.copy(
                    mortgage = Mortgage(
                        num("propertyValue", m.propertyValue),
                        day("valueAsOf", m.valueAsOf),
                        num("balance", m.balance),
                        num("ratePct", m.ratePct),
                        num("termYears", m.termYears),
                        day("asOf", m.asOf),
                    )
                )
            )
        }
        "pension" -> {
            (badNumber(change, listOf("ratePct", "balance"), true) ?: badDay(change, listOf("asOf")) ?: badRate(change))
                ?.let { return ChangeResult(error = it) }
            val p = data.pension
            ChangeResult(
                data.copy(pension = Pension(num("ratePct", p.ratePct), num("balance", p.balance), day("asOf", p.asOf)))
            )
        }
        else -> ChangeResult(error = "Unknown change kind: ${kind ?: "undefined"}")
    }
}
