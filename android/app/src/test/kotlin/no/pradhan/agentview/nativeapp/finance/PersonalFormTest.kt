package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PersonalFormTest {
    private val data = PersonalData(
        cash = listOf(CashAccount("a1", "Buffer", "DNB", 15000.0, "2026-11-01")),
        mortgage = Mortgage(propertyValue = 5_000_000.0, balance = 3_000_000.0, ratePct = 5.1, termYears = 25.0),
        budget = Budget(null, listOf(BudgetLine("b1", "Food", 6000.0))),
    )
    private fun json(s: String) = Json.parseToJsonElement(s)

    @Test fun cashFormRoundTrips() {
        val edit = PersonalEdit.Cash(data.cash[0])
        val form = initialForm(edit, data)
        assertEquals(
            mapOf("name" to "Buffer", "bank" to "DNB", "balance" to "15000", "asOf" to "2026-11-01"),
            form.values
        )
        val r = formChange(edit, form.copy(values = form.values + ("balance" to "16 500,5")))
        assertEquals(
            json("""{"kind":"cash","id":"a1","name":"Buffer","bank":"DNB","balance":16500.5,"asOf":"2026-11-01"}"""),
            r.change
        )
        assertEquals(json("""{"kind":"cash","id":"a1","remove":true}"""), removeChange(edit))
    }

    @Test fun newCashNeedsNameAndNumber() {
        val edit = PersonalEdit.Cash()
        assertEquals("Add cash account", editTitle(edit))
        assertNull(removeChange(edit))
        val empty = initialForm(edit, data)
        assertEquals("Name is needed", formChange(edit, empty).error)
        val bad = empty.copy(values = empty.values + ("name" to "Savings") + ("balance" to "12x"))
        assertEquals("Balance (NOK) must be a number", formChange(edit, bad).error)
        val ok = formChange(edit, empty.copy(values = empty.values + ("name" to "Savings") + ("balance" to "−200")))
        assertEquals(json("""{"kind":"cash","name":"Savings","bank":"","balance":-200.0}"""), ok.change)
    }

    @Test fun payslipKeepsMonthAndReadsExtras() {
        val slip = Payslip(
            month = "2026-06",
            gross = 60000.0,
            net = 41000.0,
            extras = listOf(Extra("Holiday pay", 7000.0))
        )
        val edit = PersonalEdit.Slip(slip)
        val form = initialForm(edit, data)
        assertEquals(listOf("payDate", "gross", "tax", "net", "base"), editFields(edit).map { it.key })
        assertEquals(listOf(FormLine(null, "Holiday pay", "7000")), form.lines)
        val r = formChange(edit, form.copy(lines = form.lines + FormLine(null, "", "")))
        assertEquals(
            json(
                """{"kind":"payslip","month":"2026-06","payDate":null,"gross":60000.0,"tax":null,"net":41000.0,""" +
                    """"base":null,"extras":[{"label":"Holiday pay","amount":7000.0}]}"""
            ),
            r.change,
        )
        assertEquals(
            "Bonus needs an amount",
            formChange(edit, form.copy(lines = listOf(FormLine(null, "Bonus", "")))).error
        )
        assertEquals(
            "Month must be a month (YYYY-MM)",
            formChange(PersonalEdit.Slip(), PersonalForm(mapOf("month" to "June"), emptyList())).error
        )
    }

    @Test fun budgetKeepsLineIdsAndEmptyIncome() {
        val form = initialForm(PersonalEdit.BudgetEdit, data)
        assertEquals(mapOf("income" to ""), form.values)
        val r = formChange(PersonalEdit.BudgetEdit, form.copy(lines = form.lines + FormLine(null, "Car", "2500")))
        assertEquals(
            json(
                """{"kind":"budget","income":null,"lines":[{"id":"b1","name":"Food","amount":6000.0},{"name":"Car",""" +
                    """"amount":2500.0}]}"""
            ),
            r.change
        )
    }

    @Test fun mortgageAndPensionPostEveryField() {
        val m = formChange(PersonalEdit.MortgageEdit, initialForm(PersonalEdit.MortgageEdit, data)).change!!
        assertEquals(
            json(
                """{"kind":"mortgage","propertyValue":5000000.0,"valueAsOf":null,"balance":3000000.0,"asOf":null,""" +
                    """"ratePct":5.1,"termYears":25.0}"""
            ),
            m
        )
        val bad = initialForm(PersonalEdit.PensionEdit, data).let { it.copy(values = it.values + ("asOf" to "1 Dec")) }
        assertEquals("As of must be a date (YYYY-MM-DD)", formChange(PersonalEdit.PensionEdit, bad).error)
        assertNull(removeChange(PersonalEdit.PensionEdit))
    }
}
