package no.pradhan.agentview.nativeapp.finance.personal

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.math.BigDecimal

private const val MAX_EXACT_WHOLE = 1e15
private const val MAX_GROUP = 3
private const val YEAR_CHARS = 4

// The edit sheets' form logic.
// Kroner: an amount, in which a point may separate thousands.
enum class FieldKind { Text, Kroner, Number, Day, Month }

// dated: the key of the day this amount has.
data class FormField(
    val key: String,
    val label: String,
    val kind: FieldKind,
    val required: Boolean = false,
    val dated: String? = null
)
data class FormLine(val id: String? = null, val name: String = "", val amount: String = "")

// chosen: the days the user typed, by key.
data class PersonalForm(
    val values: Map<String, String>,
    val lines: List<FormLine>,
    val chosen: Set<String> = emptySet()
)

// What a sheet edits: one section, or one cash account or payslip month (null: a new one).
sealed interface PersonalEdit {
    data class Cash(val account: CashAccount? = null) : PersonalEdit
    data class Slip(val payslip: Payslip? = null) : PersonalEdit
    data object MortgageEdit : PersonalEdit
    data object BudgetEdit : PersonalEdit
    data object PensionEdit : PersonalEdit
}

private val CASH = listOf(
    FormField("name", "Name", FieldKind.Text, true),
    FormField("bank", "Bank", FieldKind.Text),
    FormField("balance", "Balance (NOK)", FieldKind.Kroner, true, dated = "asOf"),
    FormField("asOf", "As of", FieldKind.Day),
)
private val PAYSLIP = listOf(
    FormField("month", "Month", FieldKind.Month, true),
    FormField("payDate", "Pay date", FieldKind.Day),
    FormField("gross", "Gross (NOK)", FieldKind.Kroner),
    FormField("tax", "Tax withheld (NOK)", FieldKind.Kroner),
    FormField("net", "Net (NOK)", FieldKind.Kroner),
    FormField("base", "Base salary (NOK)", FieldKind.Kroner),
)
private val MORTGAGE = listOf(
    FormField("propertyValue", "Property value (NOK)", FieldKind.Kroner, dated = "valueAsOf"),
    FormField("valueAsOf", "Value as of", FieldKind.Day),
    FormField("balance", "Balance (NOK)", FieldKind.Kroner, dated = "asOf"),
    FormField("asOf", "Balance as of", FieldKind.Day),
    FormField("ratePct", "Yearly rate (%)", FieldKind.Number),
    FormField("termYears", "Years left", FieldKind.Number),
)
private val BUDGET =
    listOf(FormField("income", "Monthly income (NOK), empty for the payslip average", FieldKind.Kroner))
private val PENSION = listOf(
    FormField("ratePct", "Employer rate (%)", FieldKind.Number),
    FormField("balance", "Balance (NOK)", FieldKind.Kroner, dated = "asOf"),
    FormField("asOf", "As of", FieldKind.Day),
)

fun editFields(edit: PersonalEdit): List<FormField> = when (edit) {
    is PersonalEdit.Cash -> CASH
    is PersonalEdit.Slip -> if (edit.payslip != null) PAYSLIP.filter { it.key != "month" } else PAYSLIP
    PersonalEdit.MortgageEdit -> MORTGAGE
    PersonalEdit.BudgetEdit -> BUDGET
    PersonalEdit.PensionEdit -> PENSION
}

fun editTitle(edit: PersonalEdit): String = when (edit) {
    is PersonalEdit.Cash -> edit.account?.let { "Edit ${it.name}" } ?: "Add cash account"
    is PersonalEdit.Slip -> edit.payslip?.let { "Edit payslip ${it.month}" } ?: "Add payslip month"
    PersonalEdit.MortgageEdit -> "Edit mortgage"
    PersonalEdit.BudgetEdit -> "Edit budget"
    PersonalEdit.PensionEdit -> "Edit pension"
}

fun linesLabel(edit: PersonalEdit): String? = when (edit) {
    PersonalEdit.BudgetEdit -> "Outgoings per month"
    is PersonalEdit.Slip -> "Extras"
    else -> null
}

// A comma as the decimal sign: a point before three digits would be read as thousands.
private fun text(n: Double?): String = when {
    n == null -> ""
    n == Math.rint(n) && Math.abs(n) < MAX_EXACT_WHOLE -> n.toLong().toString()
    else -> BigDecimal.valueOf(n).toPlainString().replace('.', ',')
}

private fun sourceOf(edit: PersonalEdit, data: PersonalData): Map<String, String> = when (edit) {
    is PersonalEdit.Cash -> edit.account?.let {
        mapOf("name" to it.name, "bank" to it.bank, "balance" to text(it.balance), "asOf" to it.asOf)
    } ?: emptyMap()
    is PersonalEdit.Slip -> edit.payslip?.let {
        mapOf(
            "month" to it.month,
            "payDate" to (it.payDate ?: ""),
            "gross" to text(it.gross),
            "tax" to text(it.tax),
            "net" to text(it.net),
            "base" to text(it.base)
        )
    } ?: emptyMap()
    PersonalEdit.MortgageEdit -> data.mortgage.let {
        mapOf(
            "propertyValue" to text(it.propertyValue),
            "valueAsOf" to (it.valueAsOf ?: ""),
            "balance" to text(it.balance),
            "asOf" to (it.asOf ?: ""),
            "ratePct" to text(it.ratePct),
            "termYears" to text(it.termYears),
        )
    }
    PersonalEdit.BudgetEdit -> mapOf("income" to text(data.budget.income))
    PersonalEdit.PensionEdit -> data.pension.let {
        mapOf("ratePct" to text(it.ratePct), "balance" to text(it.balance), "asOf" to (it.asOf ?: ""))
    }
}

fun initialForm(edit: PersonalEdit, data: PersonalData): PersonalForm {
    val src = sourceOf(edit, data)
    val lines = when (edit) {
        PersonalEdit.BudgetEdit -> data.budget.lines.map { FormLine(it.id, it.name, text(it.amount)) }
        is PersonalEdit.Slip -> edit.payslip?.extras.orEmpty().map { FormLine(null, it.label, text(it.amount)) }
        else -> emptyList()
    }
    return PersonalForm(editFields(edit).associate { it.key to (src[it.key] ?: "") }, lines)
}

// The day beside an amount: today once the amount is another one, and the first one again when it is typed back. A day
// the user chose stays (`shared/fixtures/amount-day.json`, desktop `finance/personal/edit.rs`).
fun dayFor(shown: String, first: String, changed: Boolean, chosen: Boolean, today: String): String = when {
    chosen -> shown
    changed -> today
    else -> first
}

// The form after `text` was typed in the field `f`. `first` is the form as it opened.
fun typedIn(form: PersonalForm, first: PersonalForm, f: FormField, text: String, today: String): PersonalForm {
    val next = form.copy(
        values = form.values + (f.key to text),
        chosen = if (f.kind == FieldKind.Day) form.chosen + f.key else form.chosen
    )
    val day = f.dated ?: return next
    val changed = text != first.values[f.key]
    val shown = dayFor(next.values[day] ?: "", first.values[day] ?: "", changed, day in next.chosen, today)
    return next.copy(values = next.values + (day to shown))
}

// The line under a day that the app set, null for any other field.
fun dayNote(form: PersonalForm, first: PersonalForm, f: FormField): String? =
    "Set to today because you changed the amount"
        .takeIf { f.kind == FieldKind.Day && f.key !in form.chosen && form.values[f.key] != first.values[f.key] }

// A number as typed: spaces and nbsp ignored, comma or dot decimals. Empty is Result null; unreadable is a failure.
private val SPACES = Regex("[\\s  ]")
private val LEAD_MINUS = Regex("^[−–]")
private val NUMBER = Regex("^[-+]?(\\d+\\.?\\d*|\\.\\d+)([eE][-+]?\\d+)?$")
fun readNumber(s: String): Result<Double?> {
    val t = s.replace(SPACES, "").replaceFirst(",", ".").replace(LEAD_MINUS, "-")
    if (t.isEmpty()) return Result.success(null)
    val n = if (NUMBER.matches(t)) t.toDoubleOrNull() else null
    return if (n != null && n.isFinite()) Result.success(n) else Result.failure(IllegalArgumentException(t))
}

// An amount in kroner: a point before exactly three digits separates thousands, and one that can be read two ways fails
// (`shared/fixtures/amounts.json`, desktop `finance/personal/edit.rs`).
private val THOUSANDS = Regex("\\d{3}(\\.\\d{3})*")
private fun readAmount(s: String): Result<Double?> {
    val t = s.trim()
    val whole = t.substringBefore(',')
    val after = whole.substringAfter('.', "")
    val first = whole.substringBefore('.').filter { it in '0'..'9' }
    return when {
        after.contains(SPACES) -> Result.failure(IllegalArgumentException(t))
        // "0.125" and ".500" have no thousands to separate.
        !THOUSANDS.matches(after) || first.all { it == '0' } -> readNumber(t)
        first.length > MAX_GROUP -> Result.failure(IllegalArgumentException(t))
        else -> readNumber(t.replace(".", ""))
    }
}

private val DAY_RE = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val MONTH_RE = Regex("^\\d{4}-\\d{2}$")

private fun number(f: FormField, read: Result<Double?>): Pair<JsonPrimitive?, String?> =
    read.getOrNull()?.let { JsonPrimitive(it) to null } ?: (null to "${f.label} must be a number")

private fun readField(f: FormField, raw: String): Pair<JsonPrimitive?, String?> {
    val s = raw.trim()
    if (s.isEmpty()) return if (f.required) null to "${f.label} is needed" else JsonNull to null
    return when (f.kind) {
        FieldKind.Kroner -> number(f, readAmount(s))
        FieldKind.Number -> number(f, readNumber(s))
        FieldKind.Day -> if (DAY_RE.matches(
                s
            )
        ) {
            JsonPrimitive(s) to null
        } else {
            null to "${f.label} must be a date (YYYY-MM-DD)"
        }
        FieldKind.Month -> if (MONTH_RE.matches(
                s
            )
        ) {
            JsonPrimitive(s) to null
        } else {
            null to "${f.label} must be a month (YYYY-MM)"
        }
        FieldKind.Text -> JsonPrimitive(s) to null
    }
}

private data class ReadLine(val id: String?, val name: String, val amount: Double)

private fun readLines(lines: List<FormLine>): Pair<List<ReadLine>?, String?> {
    val out = mutableListOf<ReadLine>()
    for (l in lines) {
        val name = l.name.trim()
        if (name.isEmpty() && l.amount.isBlank()) continue
        val amount = readAmount(l.amount).getOrNull()
        if (name.isEmpty()) return null to "Every line needs a name"
        if (amount == null) return null to "$name needs an amount"
        out += ReadLine(l.id, name, amount)
    }
    return out to null
}

// The one change a sheet posts, or the first field it cannot read.
data class FormChange(val change: JsonObject? = null, val error: String? = null)

fun formChange(edit: PersonalEdit, form: PersonalForm): FormChange {
    val v = linkedMapOf<String, JsonPrimitive>()
    for (f in editFields(edit)) {
        val (value, error) = readField(f, form.values[f.key] ?: "")
        if (error != null) return FormChange(error = error)
        v[f.key] = value!!
    }
    return when (edit) {
        is PersonalEdit.Cash -> FormChange(
            buildJsonObject {
                put("kind", "cash")
                edit.account?.let { put("id", it.id) }
                put("name", v["name"]!!)
                put("bank", if (v["bank"] is JsonNull) "" else v["bank"]!!.content)
                put("balance", v["balance"]!!)
                if (v["asOf"] !is JsonNull) put("asOf", v["asOf"]!!)
            }
        )
        is PersonalEdit.Slip -> {
            val (lines, error) = readLines(form.lines)
            if (error != null) return FormChange(error = error)
            FormChange(
                buildJsonObject {
                    put("kind", "payslip")
                    put("month", edit.payslip?.month ?: v["month"]!!.content)
                    v.filterKeys { it != "month" }.forEach { (k, x) -> put(k, x) }
                    put(
                        "extras",
                        JsonArray(
                            lines!!.map {
                                buildJsonObject {
                                    put("label", it.name)
                                    put("amount", it.amount)
                                }
                            }
                        )
                    )
                }
            )
        }
        PersonalEdit.BudgetEdit -> {
            val (lines, error) = readLines(form.lines)
            if (error != null) return FormChange(error = error)
            FormChange(
                buildJsonObject {
                    put("kind", "budget")
                    put("income", v["income"]!!)
                    put(
                        "lines",
                        buildJsonArray {
                            lines!!.forEach { l ->
                                add(
                                    buildJsonObject {
                                        l.id?.let { put("id", it) }
                                        put("name", l.name)
                                        put("amount", l.amount)
                                    }
                                )
                            }
                        }
                    )
                }
            )
        }
        PersonalEdit.MortgageEdit, PersonalEdit.PensionEdit -> FormChange(
            buildJsonObject {
                put("kind", if (edit == PersonalEdit.MortgageEdit) "mortgage" else "pension")
                v.forEach { (k, x) -> put(k, x) }
            }
        )
    }
}

fun removeChange(edit: PersonalEdit): JsonObject? = when {
    edit is PersonalEdit.Cash && edit.account != null -> buildJsonObject {
        put("kind", "cash")
        put("id", edit.account.id)
        put("remove", true)
    }
    edit is PersonalEdit.Slip && edit.payslip != null -> buildJsonObject {
        put("kind", "payslip")
        put("month", edit.payslip.month)
        put("remove", true)
    }
    else -> null
}

// What is asked before a remove.
data class RemoveAsk(val title: String, val detail: String)

fun removeAsk(edit: PersonalEdit): RemoveAsk? = when {
    edit is PersonalEdit.Cash && edit.account != null ->
        RemoveAsk("Remove ${edit.account.name}?", "Its balance leaves your net worth. This cannot be undone.")
    edit is PersonalEdit.Slip && edit.payslip != null -> {
        val month = edit.payslip.month
        val detail = "${month.take(YEAR_CHARS)} then misses a month. You can add it again."
        RemoveAsk("Remove the payslip for ${monthLabel(month)}?", detail)
    }
    else -> null
}
