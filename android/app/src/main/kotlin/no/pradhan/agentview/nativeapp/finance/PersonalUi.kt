package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ChartPoint
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.CurveLine
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PairBars
import no.pradhan.agentview.nativeapp.ui.PairRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.Hint
import java.text.NumberFormat
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val YEAR_CHARS = 4

// My finances (web/src/finance/Personal.tsx): income, cash, mortgage, budget, pension and net worth.
private val NB = Locale.forLanguageTag("nb-NO")
private val tnum = TextStyle(fontFeatureSettings = "tnum")
private fun amount(n: Double?) = if (n == null) "-" else NumberFormat.getIntegerInstance(NB).format(Math.round(n))
private fun nok(n: Double?) = if (n == null) "-" else "${amount(n)} NOK"
private fun one(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 1 }.format(n)
private fun pct(n: Double?) = if (n == null) "-" else "${one(n)} %"
private fun asOf(day: String?) = if (day.isNullOrEmpty()) "" else "as of $day"
private fun months(n: Int) = "$n ${if (n == 1) "month" else "months"}"
private val MONTH = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH)
private fun monthLabel(month: String) = runCatching { YearMonth.parse(month).format(MONTH) }.getOrDefault(month)
private fun extrasText(p: Payslip) = p.extras.joinToString(", ") { "${it.label} ${amount(it.amount)}" }

private data class StatItem(val label: String, val value: String, val note: String = "", val color: Color? = null)

@Composable
private fun Stats(vararg stats: StatItem) {
    Group {
        Column(Modifier.padding(Tokens.sp6), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            stats.toList().chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                    pair.forEach { s -> Stat(s.label, s.value, Modifier.weight(1f), s.color ?: av.fg, s.note) }
                    if (pair.size == 1) Column(Modifier.weight(1f)) {}
                }
            }
        }
    }
}

// Edit callback, null on read-only phones so no edit actions show.
private typealias OnEdit = ((PersonalEdit) -> Unit)?

private fun edits(onEdit: OnEdit, icon: String, label: String, edit: PersonalEdit): (@Composable RowScope.() -> Unit)? =
    onEdit?.let { e -> { IconBtn(icon, label, { e(edit) }) } }

@Composable
private fun Value(text: String) = Text(text, style = Type.subheadline.merge(tnum), color = av.fg)

fun LazyListScope.personal(load: Loaded<PersonalPage?>, now: Long, onRetry: () -> Unit, onEdit: OnEdit) {
    val page = load.data
    if (page == null) {
        item(key = "personal-wait") {
            if (load.error.isNotEmpty()) {
                EmptyState("Could not load My finances", load.error, icon = "graph-line", action = {
                    Button("Retry", onRetry, size = ButtonSize.Sm)
                })
            } else {
                Loading("Loading My finances…")
            }
        }
        return
    }
    item(key = "personal-error") { ErrorHint(load.error) }
    val data = page.data
    income(data, localDay(now).take(YEAR_CHARS).toInt(), onEdit)
    cash(data, onEdit)
    mortgage(data, onEdit)
    budget(data, onEdit)
    item(key = "pension-h") {
        SectionHeader("Pension", action = edits(onEdit, "edit", "Edit pension", PersonalEdit.PensionEdit))
    }
    item(key = "pension") {
        Stats(
            StatItem("Balance", nok(data.pension.balance), asOf(data.pension.asOf)),
            StatItem("Employer rate", pct(data.pension.ratePct))
        )
    }
    item(key = "worth") { NetWorthSection(page, localDay(now)) }
}

private fun LazyListScope.income(data: PersonalData, year: Int, onEdit: OnEdit) {
    val totals = incomeTotals(data, year)
    val slips = data.payslips.sortedByDescending { it.month }
    item(key = "income-h") {
        SectionHeader("Income", action = edits(onEdit, "add", "Add payslip month", PersonalEdit.Slip()))
    }
    if (slips.isEmpty() && totals.years.isEmpty()) {
        item(key = "income-none") { Hint("No payslips yet. Import them with the finance tool's import_payslips.") }
        return
    }
    val ytd = totals.ytd
    item(key = "income-ytd") {
        Stats(
            StatItem("Gross $year", nok(ytd.gross), months(ytd.months)),
            StatItem("Tax $year", nok(ytd.tax)),
            StatItem("Net $year", nok(ytd.net))
        )
    }
    item(key = "income-chart") {
        Column {
            SectionHeader("Last 12 months")
            Group {
                Column(Modifier.padding(Tokens.sp6)) {
                    PairBars(
                        recentPayslips(
                            data.payslips
                        ).map { PairRow(it.month, monthLabel(it.month), listOf(it.gross, it.net)) },
                        listOf(CurveLine("Gross", chartColor(0)), CurveLine("Net", chartColor(1))),
                        ::nok,
                        "Gross and net pay per month, last 12 months",
                    )
                }
            }
        }
    }
    item(key = "income-years-h") { SectionHeader("Per year") }
    lazyGroup(totals.years, { "income-year:${it.year}" }) { y ->
        val source = if (y.fromPayslips) "from payslips, ${months(y.months)}" else "annual statement"
        ListRow(y.year.toString(), "Tax ${amount(y.tax)} · Net ${amount(y.net)} · $source", fitState = true, state = {
            Value(amount(y.gross))
        })
    }
    if (slips.isEmpty()) return
    item(key = "income-months-h") { SectionHeader("Months", slips.size.toString()) }
    lazyGroup(slips, { "payslip:${it.month}" }) { p ->
        val meta = listOfNotNull(
            p.payDate?.let {
                "paid $it"
            },
            "gross ${amount(p.gross)}",
            "tax ${amount(p.tax)}",
            "base ${amount(p.base)}",
            extrasText(p).ifEmpty { null },
        ).joinToString(" · ")
        ListRow(
            if (p.edited) {
                "${monthLabel(
                    p.month
                )} · edited"
            } else {
                monthLabel(p.month)
            },
            meta,
            fitState = true,
            state = {
                Value(amount(p.net))
            },
            onClick = onEdit?.let { { it(PersonalEdit.Slip(p)) } }
        )
    }
}

private fun LazyListScope.cash(data: PersonalData, onEdit: OnEdit) {
    val c = cashSummary(data)
    item(
        key = "cash-h"
    ) { SectionHeader("Cash", action = edits(onEdit, "add", "Add cash account", PersonalEdit.Cash())) }
    item(key = "cash-total") {
        Stats(
            StatItem(
                "Total cash",
                nok(c.total),
                "covers ${c.monthsCovered?.let { one(it) } ?: "-"} months of outgoings"
            )
        )
    }
    if (data.cash.isEmpty()) {
        item(key = "cash-none") { Hint("No cash accounts yet.") }
        return
    }
    lazyGroup(data.cash, { "cash:${it.id}" }) { a ->
        ListRow(
            a.name,
            listOf(
                a.bank.ifEmpty {
                    "-"
                },
                asOf(a.asOf).ifEmpty {
                    "-"
                }
            ).joinToString(" · "),
            fitState = true,
            state = {
                Value(amount(a.balance))
            },
            onClick = onEdit?.let { { it(PersonalEdit.Cash(a)) } }
        )
    }
}

private fun LazyListScope.mortgage(data: PersonalData, onEdit: OnEdit) {
    val m = data.mortgage
    val s = mortgageSplit(m)
    item(key = "mortgage-h") {
        SectionHeader("Mortgage", action = edits(onEdit, "edit", "Edit mortgage", PersonalEdit.MortgageEdit))
    }
    item(key = "mortgage") {
        Stats(
            StatItem("Property value", nok(m.propertyValue), asOf(m.valueAsOf)),
            StatItem("Balance", nok(m.balance), asOf(m.asOf)),
            StatItem("Equity", nok(s.equity), "loan to value ${pct(s.ltvPct)}"),
            StatItem(
                "Monthly payment",
                nok(s.payment),
                "${pct(m.ratePct)} rate, ${m.termYears?.let { one(it) } ?: "-"} years left"
            ),
            StatItem("Interest this month", nok(s.interest)),
            StatItem("Principal this month", nok(s.principal)),
        )
    }
}

private fun LazyListScope.budget(data: PersonalData, onEdit: OnEdit) {
    val b = budgetSummary(data)
    item(key = "budget-h") {
        SectionHeader("Budget", action = edits(onEdit, "edit", "Edit budget", PersonalEdit.BudgetEdit))
    }
    item(key = "budget") {
        Stats(
            StatItem(
                "Monthly income",
                nok(b.income),
                if (data.budget.income == null) "average net of the last 3 payslips" else ""
            ),
            StatItem("Outgoings", nok(b.outgoings)),
            StatItem(
                "Surplus",
                nok(b.surplus),
                "savings rate ${pct(b.savingsRatePct)}",
                if (b.surplus != null && b.surplus < 0) av.loss else null
            ),
        )
    }
    if (b.lines.isEmpty()) {
        item(key = "budget-none") { Hint("No budget lines yet.") }
        return
    }
    lazyGroup(b.lines, { "budget:${it.id}" }) { l ->
        ListRow(l.name, if (l.id == MORTGAGE_LINE_ID) "from the mortgage" else null, fitState = true, state = {
            Value(amount(l.amount))
        }, onClick = if (l.id == MORTGAGE_LINE_ID) null else onEdit?.let { { it(PersonalEdit.BudgetEdit) } })
    }
}

@Composable
private fun NetWorthSection(page: PersonalPage, today: String) {
    var range by rememberSaveable { mutableStateOf("1Y") }
    val data = page.data
    val w = netWorth(data, page.investments)
    val points = remember(data.snapshots, range, today) {
        worthSeries(data.snapshots, range, today).map { ChartPoint(it.day, it.total) }
    }
    Column {
        SectionHeader("Net worth", action = { WORTH_RANGES.forEach { r -> Chip(r, { range = r }, on = r == range) } })
        Stats(
            StatItem("Cash", nok(w.cash)),
            StatItem("Investments", nok(page.investments)),
            StatItem("Home equity", nok(mortgageSplit(data.mortgage).equity)),
            StatItem("Pension", nok(data.pension.balance)),
            StatItem("Total", nok(w.total)),
        )
        Group {
            Column(Modifier.padding(Tokens.sp6), horizontalAlignment = Alignment.Start) {
                LineChart(
                    listOf(ChartSeries("worth", color = chartColor(0), points = points)),
                    ::nok,
                    "Net worth in NOK, $range"
                )
            }
        }
    }
}
