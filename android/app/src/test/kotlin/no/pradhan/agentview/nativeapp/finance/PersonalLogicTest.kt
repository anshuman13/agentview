package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class PersonalLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/personal.json").readText()).jsonObject
    private fun slip(file: String) = File("../../shared/fixtures/payslips/$file").readText()
    private fun cases(key: String) = fx[key]!!.jsonArray.map { it.jsonObject }
    private fun str(e: JsonElement?) = e!!.jsonPrimitive.content
    private fun num(e: JsonElement?) = if (e == null || e is JsonNull) null else e.jsonPrimitive.double
    private fun <T> dec(s: KSerializer<T>, e: JsonElement?): T = protocolJson.decodeFromJsonElement(s, e!!)
    private val base get() = dec(PersonalData.serializer(), fx["base"])
    private fun data(name: String) = if (name == "base") base else PersonalData()

    @Test fun parseNokCases() {
        for (c in cases("parseNok")) assertEquals(str(c["text"]), num(c["expected"]), parseNok(str(c["text"])))
    }

    @Test fun payslipCases() {
        for (c in cases("payslips")) {
            val file = str(c["file"])
            assertEquals(
                str(c["name"]),
                dec(Payslip.serializer(), c["expected"]),
                parsePayslip(slip(file), "/some/dir/$file")
            )
        }
    }

    @Test fun annualCases() {
        for (c in cases(
            "annual"
        )) assertEquals(
            str(c["name"]),
            dec(AnnualStatement.serializer(), c["expected"]),
            parseAnnual(slip(str(c["file"])), str(c["file"]))
        )
    }

    private fun parse(c: JsonObject): Any? {
        val text = c["text"]?.let { str(it) } ?: slip(str(c["file"]))
        return if (str(c["parser"]) == "annual") {
            parseAnnual(
                text,
                str(c["fileName"])
            )
        } else {
            parsePayslip(text, str(c["fileName"]))
        }
    }

    @Test fun monthFromTextCases() {
        for (c in cases("monthFromText")) {
            val got = when (
                val p = parse(
                    c
                )
            ) { is Payslip -> p.month
                is AnnualStatement -> p.year.toString()
                else -> null }
            assertEquals(str(c["name"]), str(c["expected"]), got)
        }
    }

    @Test fun refusedCases() {
        for (c in cases("refused")) assertNull(str(c["name"]), parse(c))
    }

    @Test fun mergePayslipsCases() {
        val list = ListSerializer(Payslip.serializer())
        for (c in cases("mergePayslips")) {
            assertEquals(
                str(c["name"]),
                dec(PayslipMerge.serializer(), c["expected"]),
                mergePayslips(dec(list, c["stored"]), dec(list, c["incoming"]))
            )
        }
    }

    @Test fun incomeTotalsCases() {
        for (c in cases("incomeTotals")) {
            assertEquals(
                str(c["name"]),
                dec(IncomeTotals.serializer(), c["expected"]),
                incomeTotals(dec(PersonalData.serializer(), c["data"]), c["year"]!!.jsonPrimitive.int)
            )
        }
    }

    @Test fun mortgageSplitCases() {
        for (c in cases(
            "mortgageSplit"
        )) assertEquals(
            str(c["name"]),
            dec(MortgageSplit.serializer(), c["expected"]),
            mortgageSplit(dec(Mortgage.serializer(), c["mortgage"]))
        )
    }

    @Test fun budgetSummaryCases() {
        for (c in cases(
            "budgetSummary"
        )) assertEquals(
            str(c["name"]),
            dec(BudgetSummary.serializer(), c["expected"]),
            budgetSummary(dec(PersonalData.serializer(), c["data"]))
        )
    }

    @Test fun cashSummaryCases() {
        for (c in cases(
            "cashSummary"
        )) assertEquals(
            str(c["name"]),
            dec(CashSummary.serializer(), c["expected"]),
            cashSummary(dec(PersonalData.serializer(), c["data"]))
        )
    }

    @Test fun netWorthCases() {
        for (c in cases(
            "netWorth"
        )) assertEquals(
            str(c["name"]),
            dec(NetWorth.serializer(), c["expected"]),
            netWorth(data(str(c["data"])), num(c["investments"]))
        )
    }

    @Test fun addSnapshotCases() {
        for (c in cases("addSnapshot")) {
            val out = c["values"]!!.jsonArray.fold(
                base
            ) { d, v -> addSnapshot(d, str(c["day"]), dec(NetWorth.serializer(), v)) }
            assertEquals(
                str(c["name"]),
                dec(ListSerializer(NetWorthSnapshot.serializer()), c["expected"]),
                out.snapshots
            )
        }
    }

    @Test fun applyChangeCases() {
        val today = str(fx["applyChangeToday"])
        for (c in cases("applyChange")) {
            val name = str(c["name"])
            val before = base
            val out = applyChange(before, c["change"]!!.jsonObject, today)
            val want = if (c.containsKey("error")) {
                ChangeResult(error = str(c["error"]))
            } else {
                ChangeResult(
                    dec(PersonalData.serializer(), JsonObject(fx["base"]!!.jsonObject + c["expect"]!!.jsonObject))
                )
            }
            assertEquals(name, want, out)
            assertEquals(name, base, before)
        }
    }

    @Test fun recentPayslipsKeepsTheLastMonthsOldestFirst() {
        val slips = listOf("2025-03", "2025-01", "2025-02", "2024-12").map { Payslip(month = it) }
        assertEquals(listOf("2025-01", "2025-02", "2025-03"), recentPayslips(slips, 3).map { it.month })
        assertEquals(4, recentPayslips(slips).size)
    }

    @Test fun worthSeriesFiltersByRange() {
        val snaps = listOf(
            "2025-06-01",
            "2024-01-01",
            "2025-12-31",
            "2026-01-02"
        ).map { NetWorthSnapshot(it, 1.0, 2.0, 3.0, 4.0, 10.0) }
        assertEquals(listOf("2025-06-01", "2025-12-31"), worthSeries(snaps, "1Y", "2026-01-01").map { it.day })
        assertEquals(
            listOf("2024-01-01", "2025-06-01", "2025-12-31"),
            worthSeries(snaps, "All", "2026-01-01").map { it.day }
        )
    }

    @Test fun parsePersonalReadsThePage() {
        val page =
            parsePersonal(
                """{"data":{"cash":[{"id":"c1","name":"Spare","balance":1000}],"extra":1},"investments":null}"""
            )
        assertEquals(1000.0, page.data.cash.single().balance, 0.0)
        assertNull(page.investments)
        assertEquals(5.5, parsePersonal("""{"data":{},"investments":5.5}""").investments)
    }
}
