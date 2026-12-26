package no.pradhan.agentview.nativeapp.finance.personal

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class PersonalFormTest {
    private val data = PersonalData(
        cash = listOf(CashAccount("a1", "Buffer", "DNB", 15000.0, "2026-11-01")),
        mortgage = Mortgage(propertyValue = 5_000_000.0, balance = 3_000_000.0, ratePct = 5.1, termYears = 25.0),
        budget = Budget(null, listOf(BudgetLine("b1", "Food", 6000.0))),
    )
    private fun json(s: String) = Json.parseToJsonElement(s)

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

    @Test fun aPointBeforeThreeDigitsPartsThousandsInKroner() {
        fun cash(text: String): FormChange {
            val values = mapOf("name" to "Savings", "balance" to text)
            return formChange(PersonalEdit.Cash(), PersonalForm(values, emptyList()))
        }
        fun line(text: String) =
            formChange(PersonalEdit.BudgetEdit, PersonalForm(emptyMap(), listOf(FormLine(null, "Food", text))))
        for (c in json(File("../../shared/fixtures/amounts.json").readText()).jsonArray) {
            val text = c.jsonObject.getValue("text").jsonPrimitive.content
            val want = c.jsonObject.getValue("expected").jsonPrimitive.doubleOrNull
            val field = cash(text)
            assertEquals(text, want, field.change?.get("balance")?.jsonPrimitive?.doubleOrNull)
            assertEquals(text, if (want == null) "Balance (NOK) must be a number" else null, field.error)
            val row = line(text)
            val amount = row.change?.get("lines")?.jsonArray?.single()?.jsonObject?.get("amount")
            assertEquals(text, want, amount?.jsonPrimitive?.doubleOrNull)
            assertEquals(text, if (want == null) "Food needs an amount" else null, row.error)
        }
    }

    @Test fun anUntouchedFormIsSavedAsItWas() {
        val stored = PersonalData(
            mortgage = Mortgage(
                propertyValue = 12_345_678.912,
                balance = 1234.567,
                ratePct = 5.125,
                termYears = 12.125,
            ),
            budget = Budget(1234.567, listOf(BudgetLine("b1", "Food", 1234.567))),
        )
        val home = initialForm(PersonalEdit.MortgageEdit, stored)
        assertEquals("1234,567", home.values["balance"])
        assertEquals(
            json(
                """{"kind":"mortgage","propertyValue":1.2345678912E7,"valueAsOf":null,"balance":1234.567,""" +
                    """"asOf":null,"ratePct":5.125,"termYears":12.125}"""
            ),
            formChange(PersonalEdit.MortgageEdit, home).change,
        )
        val typed = home.copy(values = home.values + ("ratePct" to "5.125") + ("termYears" to "12.125"))
        assertEquals(formChange(PersonalEdit.MortgageEdit, home), formChange(PersonalEdit.MortgageEdit, typed))
        assertEquals(
            json("""{"kind":"budget","income":1234.567,"lines":[{"id":"b1","name":"Food","amount":1234.567}]}"""),
            formChange(PersonalEdit.BudgetEdit, initialForm(PersonalEdit.BudgetEdit, stored)).change,
        )
    }

    @Test fun theDayBesideAnAmount() {
        for (c in json(File("../../shared/fixtures/amount-day.json").readText()).jsonArray) {
            fun text(key: String) = c.jsonObject.getValue(key).jsonPrimitive.content
            fun on(key: String) = text(key) == "true"
            val got = dayFor(text("shown"), text("first"), on("changed"), on("chosen"), "2026-12-16")
            assertEquals(text("name"), text("expected"), got)
        }
    }

    @Test fun aNewAmountGetsTodayInAllFour() {
        val old = "2026-11-02"
        val today = "2026-12-16"
        val stored = PersonalData(
            mortgage = Mortgage(propertyValue = 5000.0, valueAsOf = old, balance = 3000.0, asOf = old),
            pension = Pension(balance = 100.0, asOf = old),
        )
        val account = PersonalEdit.Cash(CashAccount("a1", "Buffer", "Example Bank", 15000.0, old))
        val amounts = listOf(
            Triple(account, "balance", "asOf"),
            Triple(PersonalEdit.MortgageEdit, "propertyValue", "valueAsOf"),
            Triple(PersonalEdit.MortgageEdit, "balance", "asOf"),
            Triple(PersonalEdit.PensionEdit, "balance", "asOf"),
        )
        for ((edit, amount, day) in amounts) {
            val first = initialForm(edit, stored)
            fun field(key: String) = editFields(edit).single { it.key == key }
            fun PersonalForm.type(key: String, text: String) = typedIn(this, first, field(key), text, today)
            val typed = first.type(amount, "7000")
            // Only the day of this amount changes.
            assertEquals(first.values + (amount to "7000") + (day to today), typed.values)
            assertEquals(today, formChange(edit, typed).change?.get(day)?.jsonPrimitive?.content)
            assertEquals("Set to today because you changed the amount", dayNote(typed, first, field(day)))
            assertNull(dayNote(typed, first, field(amount)))
            assertNull(dayNote(first, first, field(day)))
            assertEquals(first, typed.type(amount, first.values.getValue(amount)))
            // The old day, typed on purpose, stays.
            val chosen = typed.type(day, old).type(amount, "8000")
            assertEquals(old, chosen.values[day])
            assertNull(dayNote(chosen, first, field(day)))
        }
    }

    @Test fun removingAsksFirst() {
        val account = PersonalEdit.Cash(data.cash.single())
        assertEquals(
            RemoveAsk("Remove Buffer?", "Its balance leaves your net worth. This cannot be undone."),
            removeAsk(account)
        )
        assertEquals(
            RemoveAsk("Remove the payslip for Jun 2026?", "2026 then misses a month. You can add it again."),
            removeAsk(PersonalEdit.Slip(Payslip(month = "2026-06")))
        )
        // What can be removed has a question, and nothing else has one.
        val edits = listOf(
            account,
            PersonalEdit.Slip(Payslip(month = "2026-06")),
            PersonalEdit.Cash(),
            PersonalEdit.Slip(),
            PersonalEdit.MortgageEdit,
            PersonalEdit.BudgetEdit,
            PersonalEdit.PensionEdit
        )
        for (e in edits) assertEquals(removeChange(e) == null, removeAsk(e) == null)
    }
}
