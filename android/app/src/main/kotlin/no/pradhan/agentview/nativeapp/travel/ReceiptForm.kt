package no.pradhan.agentview.nativeapp.travel

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal enum class ReceiptField { Merchant, Amount, Currency, Date, Category, Note }

private fun valuesOf(r: Receipt) = mapOf(
    ReceiptField.Merchant to r.merchant,
    ReceiptField.Amount to r.amount?.let(::formatAmount).orEmpty(),
    ReceiptField.Currency to r.currency,
    ReceiptField.Date to r.date,
    ReceiptField.Category to r.category,
    ReceiptField.Note to r.note,
)

// A receipt open for typing. `base` is what the receipt holds, `read` what Mekk read while the form was open.
internal data class ReceiptForm(
    private val pending: Boolean,
    private val base: Map<ReceiptField, String>,
    private val typed: Map<ReceiptField, String> = base,
    private val read: Map<ReceiptField, String> = emptyMap(),
) {
    constructor(r: Receipt) : this(r.read == "pending", valuesOf(r))

    val changed get() = typed != base

    operator fun get(field: ReceiptField) = typed.getValue(field)
    fun type(field: ReceiptField, value: String) = copy(typed = typed + (field to value))

    // What Mekk read in a field that holds something else.
    fun offer(field: ReceiptField) = read[field]?.takeIf { it != typed[field] }

    // Fills in the fields that were not typed in.
    fun follow(r: Receipt): ReceiptForm {
        val now = valuesOf(r)
        val done = pending && r.read == "done"
        return ReceiptForm(
            r.read == "pending",
            now,
            typed.mapValues { (f, v) -> if (v == base[f]) now.getValue(f) else v },
            if (done) now.filter { (f, v) -> v.isNotEmpty() && v != base[f] } else read,
        )
    }

    // Only the fields that were typed in, so a save never undoes what was read meanwhile.
    fun json(id: String) = buildJsonObject {
        put("id", id)
        typed.filter { (f, v) -> v != base[f] }.forEach { (f, v) -> put(f.name.lowercase(), v) }
    }.toString()
}
