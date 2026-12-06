package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class FinanceLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/finance.json").readText()).jsonObject
    private fun str(e: JsonElement?) = e!!.jsonPrimitive.content
    private fun strs(e: JsonElement?) = e!!.jsonArray.map { str(it) }
    private fun data(e: JsonElement) = protocolJson.decodeFromJsonElement(FinanceData.serializer(), e)
    private fun num(e: JsonElement?) = if (e == null || e is JsonNull) null else e.jsonPrimitive.double
    private fun round(n: Double?) = n?.let { Math.round(it * 1e6) / 1e6 }
    private fun near(name: String, want: Double?, got: Double?) = assertEquals(name, round(want), round(got))

    private val views get() = fx["views"]!!.jsonObject
    private val txnViews get() = fx["txnViews"]!!.jsonObject

    @Test fun viewsHaveLabelsInWebOrder() {
        assertEquals(listOf("markets", "portfolio", "watchlist", "personal"), FINANCE_VIEWS)
        assertEquals(FINANCE_VIEWS, FINANCE_VIEW_LABEL.keys.toList())
        assertEquals("My finances", FINANCE_VIEW_LABEL["personal"])
    }

    @Test fun summaryMatchesTheSharedCase() {
        val want = views["summary"]!!.jsonObject
        val s = summary(data(views["data"]!!))
        near("total", num(want["totalNok"]), s.totalNok)
        fun shares(e: JsonElement?) = e!!.jsonArray.map {
            it.jsonObject.let { o ->
                Share(
                    str(o["key"]),
                    str(o["label"]),
                    o["valueNok"]!!.jsonPrimitive.double,
                    o["share"]!!.jsonPrimitive.double
                )
            }
        }
        assertEquals(shares(want["byAccount"]), s.byAccount)
        assertEquals(shares(want["byCurrency"]), s.byCurrency)
        assertEquals(want["missingNok"]!!.jsonPrimitive.int, s.missingNok)
        assertEquals(str(want["note"]), s.note)
        assertEquals(Summary(0.0, emptyList(), emptyList(), 0, ""), summary(FinanceData()))
    }

    @Test fun holdingRowsMatchTheSharedCase() {
        val want = views["holdingRows"]!!.jsonObject
        val d = data(views["data"]!!)
        HOLDING_SORTS.forEach { assertEquals(it, strs(want[it]), holdingRows(d, it).map { r -> r.symbol }) }
        holdingRows(d).forEach { r ->
            val o = want["rows"]!!.jsonObject[r.symbol]!!.jsonObject
            assertEquals(str(o["accountId"]), r.accountId)
            assertEquals(str(o["currency"]), r.currency)
            near("${r.symbol} quantity", num(o["quantity"]), r.quantity)
            near("${r.symbol} valueLocal", num(o["valueLocal"]), r.valueLocal)
            near("${r.symbol} costNok", num(o["costNok"]), r.costNok)
            near("${r.symbol} valueNok", num(o["valueNok"]), r.valueNok)
            near("${r.symbol} gainNok", num(o["gainNok"]), r.gainNok)
            near("${r.symbol} gainPct", num(o["gainPct"]), r.gainPct)
            near("${r.symbol} weight", num(o["weight"]), r.weight)
        }
    }

    @Test fun tradeGapMatchesTheSharedCases() {
        val g = fx["tradeGap"]!!.jsonObject
        val d = data(g["data"]!!)
        g["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            assertEquals(
                str(o["name"]),
                o["expected"].let { if (it is JsonNull) null else str(it) },
                tradeGap(d, str(o["symbol"]))
            )
        }
        assertEquals(
            str(g["noTxns"]!!.jsonObject["expected"]),
            tradeGap(d.copy(txns = emptyList()), str(g["noTxns"]!!.jsonObject["symbol"]))
        )
    }

    @Test fun stalenessMatchesTheSharedCases() {
        fx["staleness"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val want = o["expected"]!!.jsonObject
            assertEquals(
                str(o["name"]),
                Staleness(str(want["text"]), want["stale"]!!.jsonPrimitive.boolean),
                staleness(o["updatedAt"]!!.jsonPrimitive.long, o["now"]!!.jsonPrimitive.long)
            )
        }
    }

    @Test fun filterTxnsMatchesTheSharedCases() {
        val txns = data(kotlinx.serialization.json.buildJsonObject { put("txns", txnViews["txns"]!!) }).txns
        txnViews["filterTxns"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val f = o["filter"]!!.jsonObject
            fun field(k: String) = f[k]?.jsonPrimitive?.content ?: ""
            assertEquals(
                str(o["name"]),
                strs(o["keys"]),
                filterTxns(
                    txns,
                    TxnFilter(field("account"), field("type"), field("text"), field("from"), field("to"))
                ).map { it.key }
            )
        }
    }

    @Test fun dividendsAndFeesMatchTheSharedCase() {
        val want = txnViews["dividendsAndFees"]!!.jsonObject
        val got = dividendsAndFees(data(kotlinx.serialization.json.buildJsonObject { put("txns", txnViews["txns"]!!) }))
        val years = want["years"]!!.jsonArray.map { it.jsonObject }
        assertEquals(years.map { str(it["year"]) }, got.years.map { it.year })
        years.zip(got.years).forEach { (w, y) ->
            near("${y.year} dividends", num(w["dividendsNok"]), y.dividendsNok)
            near("${y.year} tax", num(w["taxNok"]), y.taxNok)
            near("${y.year} fees", num(w["feesNok"]), y.feesNok)
            near("${y.year} interest", num(w["interestNok"]), y.interestNok)
        }
        val inst = want["byInstrument"]!!.jsonArray.map { it.jsonObject }
        assertEquals(
            inst.map { listOf(str(it["symbol"]), str(it["name"]), str(it["count"]), str(it["lastDate"])) },
            got.byInstrument.map { listOf(it.symbol, it.name, "${it.count}", it.lastDate) }
        )
        inst.zip(got.byInstrument).forEach { (w, i) -> near(i.symbol, num(w["dividendsNok"]), i.dividendsNok) }
        assertEquals(want["missingNok"]!!.jsonPrimitive.int, got.missingNok)
        assertEquals(str(want["note"]), got.note)
    }

    @Test fun valueSeriesMatchesTheSharedCases() {
        val vs = fx["valueSeries"]!!.jsonObject
        val snapshots = vs["snapshots"]!!.jsonArray.map {
            protocolJson.decodeFromJsonElement(
                Snapshot.serializer(),
                it
            )
        }
        vs["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val want = o["points"]!!.jsonArray.map {
                it.jsonObject.let { p ->
                    SeriesPoint(
                        str(p["day"]),
                        p["valueNok"]!!.jsonPrimitive.double
                    )
                }
            }
            assertEquals(str(o["name"]), want, valueSeries(snapshots, str(o["range"]), str(vs["today"])))
        }
        assertEquals(emptyList<SeriesPoint>(), valueSeries(emptyList(), "1M", str(vs["today"])))
    }

    @Test fun lineToneMatchesWeb() {
        fx["lineTone"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            assertEquals(str(o["expected"]), lineTone(o["change"]!!.jsonPrimitive.double))
        }
    }

    @Test fun financeAskMatchesWeb() {
        fx["financeAsk"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            assertEquals(
                str(o["name"]),
                str(o["expected"]),
                financeAsk(
                    data(o["data"]!!),
                    o["now"]!!.jsonPrimitive.long,
                    o["hidden"]?.jsonPrimitive?.boolean ?: false
                )
            )
        }
        assertEquals("No finance data yet.", financeText(FinanceData(), 0))
    }

    @Test fun syncErrorHintAsksForSignInOnlyWhenNotConnected() {
        assertEquals("Sign in to the IB connector in claude.ai", syncErrorHint(IB_NOT_CONNECTED))
        assertEquals("", syncErrorHint("IB sync timed out"))
    }
}
