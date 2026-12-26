package no.pradhan.agentview.nativeapp.finance.personal

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.CurveLine
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.KeyValueItem
import io.github.anshuman13.tilework.KeyValueList
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.PairBars
import io.github.anshuman13.tilework.PairRow
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SettingsRow
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.chartColor
import io.github.anshuman13.tilework.lazyGroup
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.Amount
import no.pradhan.agentview.nativeapp.finance.FinancePage
import no.pradhan.agentview.nativeapp.finance.NotUpdated
import no.pradhan.agentview.nativeapp.finance.Waiting
import no.pradhan.agentview.nativeapp.finance.dayText
import no.pradhan.agentview.nativeapp.finance.factsMenu
import no.pradhan.agentview.nativeapp.finance.kroner
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PageBody
import java.text.NumberFormat
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val YEAR_CHARS = 4

// The pages behind Overview's rows: the home and its loan, cash, pension, this month's budget, and pay.
private val NB = Locale.forLanguageTag("nb-NO")
private fun amount(n: Double?) = if (n == null) "-" else kroner(n)
private fun one(n: Double) = NumberFormat.getNumberInstance(NB).apply { maximumFractionDigits = 1 }.format(n)
private fun pct(n: Double?) = if (n == null) "-" else "${one(n)} %"
private fun months(n: Int) = "$n ${if (n == 1) "month" else "months"}"
private val MONTH = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH)
internal fun monthLabel(month: String) = runCatching { YearMonth.parse(month).format(MONTH) }.getOrDefault(month)
private fun extrasText(p: Payslip) = p.extras.joinToString(", ") { "${it.label} ${amount(it.amount)}" }

// Edit callback, null on read-only phones so no edit actions show.
private typealias OnEdit = ((PersonalEdit) -> Unit)?

private class PageEdit(val icon: String, val label: String, val edit: PersonalEdit)

private fun pageEdit(page: FinancePage): PageEdit = when (page) {
    FinancePage.Home -> PageEdit("edit", "Edit mortgage", PersonalEdit.MortgageEdit)
    FinancePage.Cash -> PageEdit("add", "Add cash account", PersonalEdit.Cash())
    FinancePage.Pension -> PageEdit("edit", "Edit pension", PersonalEdit.PensionEdit)
    FinancePage.Pay -> PageEdit("add", "Add payslip month", PersonalEdit.Slip())
    else -> PageEdit("edit", "Edit budget", PersonalEdit.BudgetEdit)
}

@Composable
internal fun MoneyPage(
    hub: Hub,
    load: Loaded<PersonalPage?>,
    page: FinancePage,
    today: String,
    onRetry: () -> Unit,
    onPage: (FinancePage) -> Unit,
    onBack: () -> Unit
) {
    var editing by remember { mutableStateOf<PersonalEdit?>(null) }
    val data = load.data?.data
    val onEdit: OnEdit = { e: PersonalEdit -> editing = e }.takeIf { !hub.readOnly }
    Column(Modifier.fillMaxSize()) {
        PageHeader(page.title, onBack = onBack) {
            val e = pageEdit(page)
            if (data != null && onEdit != null) IconBtn(e.icon, e.label, { onEdit(e.edit) })
        }
        PageBody {
            if (data == null) {
                Waiting("your money", load.error, onRetry)
            } else {
                LazyColumn(Modifier.fillMaxSize()) {
                    oldNotice(load.error, onRetry)
                    moneyFacts(page, data, today, onEdit) { onPage(FinancePage.Pay) }
                }
            }
        }
        val edit = editing
        if (edit != null && data != null) PersonalSheet(hub, edit, data, { editing = null }, onRetry)
    }
}

private fun LazyListScope.oldNotice(error: String, onRetry: () -> Unit) {
    if (error.isNotEmpty()) item(key = "old") { NotUpdated(onRetry) }
}

private fun LazyListScope.moneyFacts(
    page: FinancePage,
    data: PersonalData,
    today: String,
    onEdit: OnEdit,
    onPay: () -> Unit
) = when (page) {
    FinancePage.Home -> item(key = "home") { HomeFacts(data.mortgage, today) }
    FinancePage.Cash -> cash(data, today, onEdit)
    FinancePage.Pension -> item(key = "pension") { PensionFacts(data.pension, today) }
    FinancePage.Pay -> pay(data, today.take(YEAR_CHARS).toInt(), onEdit)
    else -> month(data, onEdit, onPay)
}

// An amount and the day it is from.
private fun dated(n: Double?, day: String?, today: String): String =
    listOfNotNull(amount(n), day?.takeIf { it.isNotEmpty() }?.let { dayText(it, today) }).joinToString(" · ")

@Composable
private fun HomeFacts(m: Mortgage, today: String) {
    val s = mortgageSplit(m)
    KeyValueList(
        listOf(
            KeyValueItem("Yours", amount(s.equity)),
            KeyValueItem("Value", dated(m.propertyValue, m.valueAsOf, today)),
            KeyValueItem("Loan", dated(m.balance, m.asOf, today)),
            KeyValueItem("Loan to value", pct(s.ltvPct)),
            KeyValueItem("Rate", pct(m.ratePct)),
            KeyValueItem("Years left", m.termYears?.let(::one) ?: "-"),
            KeyValueItem("Monthly payment", amount(s.payment)),
            KeyValueItem("Interest this month", amount(s.interest)),
            KeyValueItem("Principal this month", amount(s.principal))
        )
    )
}

@Composable
private fun PensionFacts(p: Pension, today: String) = KeyValueList(
    listOf(
        KeyValueItem("Balance", dated(p.balance, p.asOf, today)),
        KeyValueItem("Employer rate", pct(p.ratePct))
    )
)

private fun LazyListScope.cash(data: PersonalData, today: String, onEdit: OnEdit) {
    if (data.cash.isEmpty()) {
        item(key = "cash-none") { HintLine("No cash accounts yet") }
        return
    }
    val c = cashSummary(data)
    item(key = "cash-total") {
        KeyValueList(
            listOfNotNull(
                KeyValueItem("Total", amount(c.total)),
                c.monthsCovered?.let { KeyValueItem("Covers outgoings for", "${one(it)} months") }
            )
        )
    }
    item(key = "cash-h") { SectionHeader("Accounts") }
    lazyGroup(data.cash, { "cash:${it.id}" }) { a ->
        val day = a.asOf.takeIf { it.isNotEmpty() }?.let { dayText(it, today) }
        ListRow(
            a.name,
            listOfNotNull(a.bank.ifEmpty { null }, day).joinToString(" · "),
            fitState = true,
            state = { Amount(amount(a.balance)) },
            onClick = onEdit?.let { { it(PersonalEdit.Cash(a)) } }
        )
    }
}

private fun LazyListScope.month(data: PersonalData, onEdit: OnEdit, onPay: () -> Unit) {
    val b = budgetSummary(data)
    val slip = recentPayslips(data.payslips, 1).firstOrNull()
    item(key = "month") {
        KeyValueList(
            listOf(
                KeyValueItem("Left over", amount(b.surplus)),
                KeyValueItem(if (data.budget.income == null) "Usual pay" else "Income", amount(b.income)),
                KeyValueItem("Outgoings", amount(b.outgoings)),
                KeyValueItem("Savings rate", pct(b.savingsRatePct))
            )
        )
    }
    item(key = "pay") {
        SettingsRow(
            "Pay",
            value = slip?.let { "Last ${monthLabel(it.month)}" } ?: "No payslips",
            onClick = onPay
        )
    }
    if (b.lines.isEmpty()) return
    item(key = "budget-h") { SectionHeader("Outgoings") }
    items(b.lines, key = { "budget:${it.id}" }) { l ->
        // The mortgage's payment comes from the home's page, so it is not edited here.
        val edit = onEdit?.takeIf { l.id != MORTGAGE_LINE_ID }
        SettingsRow(
            l.name,
            value = amount(l.amount),
            onClick = edit?.let { { it(PersonalEdit.BudgetEdit) } }
        )
    }
}

private fun LazyListScope.pay(data: PersonalData, year: Int, onEdit: OnEdit) {
    val totals = incomeTotals(data, year)
    if (totals.years.isEmpty()) {
        item(key = "pay-none") { HintLine("No payslips yet. Import them with the finance tool's import_payslips.") }
        return
    }
    val ytd = totals.ytd
    item(key = "pay-year") {
        KeyValueList(
            listOf(
                KeyValueItem("Net $year", amount(ytd.net)),
                KeyValueItem("Tax $year", amount(ytd.tax)),
                KeyValueItem("Gross $year, ${months(ytd.months)}", amount(ytd.gross))
            )
        )
    }
    item(key = "pay-chart") { PayLastYear(data.payslips) }
    item(key = "pay-years") { SectionHeader("Per year") }
    lazyGroup(totals.years, { "pay-year:${it.year}" }) { y -> YearRow(y) }
    val slips = data.payslips.sortedByDescending { it.month }
    if (slips.isEmpty()) return
    item(key = "pay-months") { SectionHeader("Per month") }
    lazyGroup(slips, { "payslip:${it.month}" }) { p ->
        PayslipRow(p, onEdit?.let { { it(PersonalEdit.Slip(p)) } })
    }
}

@Composable
private fun PayLastYear(payslips: List<Payslip>) = Column {
    SectionHeader("Last 12 months")
    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) {
        PairBars(
            recentPayslips(payslips).map { PairRow(it.month, monthLabel(it.month), listOf(it.gross, it.net)) },
            listOf(CurveLine("Gross", chartColor(0)), CurveLine("Net", chartColor(1))),
            ::kroner,
            "Gross and net pay per month, last 12 months"
        )
    }
}

@Composable
private fun YearRow(y: IncomeTotal) = ListRow(
    y.year.toString(),
    "Net ${amount(y.net)} · ${if (y.fromPayslips) "from payslips, ${months(y.months)}" else "annual statement"}",
    fitState = true,
    menu = factsMenu("Tax ${amount(y.tax)}"),
    state = { Amount(amount(y.gross)) }
)

@Composable
private fun PayslipRow(p: Payslip, onClick: (() -> Unit)?) = ListRow(
    if (p.edited) "${monthLabel(p.month)} · edited" else monthLabel(p.month),
    listOfNotNull(p.payDate?.let { "paid $it" }, "net ${amount(p.net)}").joinToString(" · "),
    fitState = true,
    menu = factsMenu("tax ${amount(p.tax)}", "base ${amount(p.base)}", extrasText(p)),
    state = { Amount(amount(p.gross)) },
    onClick = onClick
)
