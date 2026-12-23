package no.pradhan.agentview.nativeapp.finance.markets

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.finance.FinanceData
import no.pradhan.agentview.nativeapp.finance.Holding
import no.pradhan.agentview.nativeapp.finance.HoldingRow
import no.pradhan.agentview.nativeapp.finance.SeriesPoint
import no.pradhan.agentview.nativeapp.finance.Share
import no.pradhan.agentview.nativeapp.finance.Snapshot
import no.pradhan.agentview.nativeapp.finance.Txn
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class MarketLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/market.json").readText()).jsonObject
    private fun cases(key: String) = fx[key]!!.jsonArray.map { it.jsonObject }
    private fun str(e: JsonElement?) = e!!.jsonPrimitive.content
    private fun num(e: JsonElement?) = if (e == null || e is JsonNull) null else e.jsonPrimitive.double
    private fun <T> dec(s: KSerializer<T>, e: JsonElement?): T = protocolJson.decodeFromJsonElement(s, e ?: JsonNull)
    private fun <T> list(s: KSerializer<T>, e: JsonElement?) = dec(ListSerializer(s), e)
    private fun name(c: JsonObject) = str(c["name"])
    private val txnList = ListSerializer(Txn.serializer())
    private val bars = ListSerializer(Bar.serializer())

    @Test fun quoteSessionMatchesTheSharedCases() = cases("quoteSession").forEach { c ->
        assertEquals(
            name(c),
            c["expected"]!!.jsonPrimitive.content,
            quoteSession(c["at"]!!.jsonPrimitive.long, c["currency"]!!.jsonPrimitive.content)
        )
    }

    @Test fun quotesAsOfMatchesTheSharedCases() = cases("quotesAsOf").forEach { c ->
        val market =
            MarketData(
                watchlist = list(WatchEntry.serializer(), c["watchlist"]),
                quotes = dec(MapSerializer(String.serializer(), Quote.serializer()), c["quotes"])
            )
        assertEquals(name(c), dec(QuotesAsOf.serializer().nullable, c["expected"]), quotesAsOf(market))
    }

    @Test fun chartClosesMatchesTheSharedCases() = cases("chartCloses").forEach { c ->
        assertEquals(
            name(c),
            dec(bars, c["expected"]),
            chartCloses(dec(bars, c["rows"]), dec(Quote.serializer().nullable, c["quote"]), str(c["currency"]))
        )
    }

    @Test fun ivNoteMatchesTheSharedCases() = cases("ivNote").forEach { c ->
        val snap =
            OptionSnap(
                call = OptionSide(iv = num(c["callIv"])),
                put = OptionSide(iv = num(c["putIv"])),
                at = c["at"]!!.jsonPrimitive.long
            )
        assertEquals(
            name(c),
            (c["expected"] as? JsonPrimitive)?.contentOrNull,
            ivNote(snap, (c["market"] as? JsonPrimitive)?.contentOrNull ?: "us")
        )
    }

    @Test fun holidayListsReachMoreThan60DaysPastToday() = listOf(
        NYSE_HOLIDAYS,
        EUREX_HOLIDAYS,
        NYSE_EARLY_CLOSES,
        OSLO_HOLIDAYS,
        JPX_HOLIDAYS,
        HKEX_HOLIDAYS
    ).forEach { days ->
        val last = days.maxOf { it.take(4).toInt() }
        assertTrue("add ${last + 1} exchange holidays", java.time.LocalDate.now().plusDays(60).year <= last)
    }

    @Test fun breakEvenMatchesTheSharedCases() = cases("breakEven").forEach { c ->
        assertEquals(
            name(c),
            num(c["expected"]),
            breakEven(str(c["kind"]), num(c["strike"])!!, num(c["bid"]), num(c["ask"]))
        )
    }

    @Test fun priceSeriesMatchesTheSharedCases() = cases("priceSeries").forEach { c ->
        assertEquals(
            name(c),
            dec(PriceSeries.serializer(), c["expected"]),
            priceSeries(dec(bars, c["bars"]), str(c["range"]), str(c["today"]))
        )
    }

    @Test fun tradeMarkersMatchTheSharedCases() = cases("tradeMarkers").forEach { c ->
        assertEquals(
            name(c),
            list(TradeMarker.serializer(), c["expected"]),
            tradeMarkers(dec(txnList, c["txns"]), str(c["symbol"]), str(c["range"]), str(c["today"]))
        )
    }

    @Test fun keyNumbersMatchTheSharedCases() = cases("keyNumbers").forEach { c ->
        val rows = c["rows"]!!.jsonArray.map { it.jsonObject }.map { o ->
            HoldingRow(
                str(
                    o["accountId"]
                ),
                str(o["symbol"]), str(o["name"]), str(o["currency"]), num(o["quantity"])!!, num(o["valueLocal"])!!,
                num(o["costNok"]), num(o["valueNok"]), num(o["gainNok"]), num(o["gainPct"]), num(o["weight"]),
            )
        }
        assertEquals(
            name(c),
            dec(KeyNumbers.serializer(), c["expected"]),
            keyNumbers(
                str(c["symbol"]),
                dec(Quote.serializer().nullable, c["quote"]),
                rows,
                dec(OptionSnap.serializer().nullable, c["options"])
            )
        )
    }

    @Test fun watchRowsMatchTheSharedCases() {
        val all = cases("watchRows")
        all.forEach { c ->
            assertEquals(
                name(c),
                list(WatchRow.serializer(), c["expected"]),
                watchRows(dec(MarketData.serializer(), c["market"]), str(c["sort"]))
            )
        }
        assertEquals(WATCH_SORTS.sorted(), all.map { str(it["sort"]) }.sorted())
    }

    @Test fun sparklineMatchesTheSharedCases() = cases("sparkline").forEach { c ->
        assertEquals(
            name(c),
            dec(Sparkline.serializer(), c["expected"]),
            sparkline(dec(bars, c["bars"]), str(c["today"]))
        )
    }

    @Test fun rebasedMatchesTheSharedCases() = cases("rebased").forEach { c ->
        assertEquals(
            name(c),
            list(Line.serializer(), c["expected"]),
            rebased(list(Line.serializer(), c["series"]), str(c["range"]), str(c["today"]))
        )
    }

    @Test fun portfolioLineMatchesTheSharedCases() = cases("portfolioLine").forEach { c ->
        val values = c["values"]!!.jsonArray.map {
            it.jsonObject.let { p ->
                SeriesPoint(
                    str(p["day"]),
                    num(p["valueNok"])!!
                )
            }
        }
        assertEquals(
            name(c),
            dec(PortfolioLine.serializer(), c["expected"]),
            portfolioLine(list(Snapshot.serializer(), c["snapshots"]), values, str(c["range"]), str(c["today"]))
        )
    }

    @Test fun drawdownMatchesTheSharedCases() = cases("drawdown").forEach { c ->
        val series = c["series"]!!.jsonArray.map {
            it.jsonObject.let { p ->
                SeriesPoint(
                    str(p["day"]),
                    num(p["valueNok"])!!
                )
            }
        }
        assertEquals(name(c), dec(Drawdown.serializer(), c["expected"]), drawdown(series))
    }

    @Test fun namedHoldingsMatchTheSharedCases() = cases("namedHoldings").forEach { c ->
        val data = FinanceData(holdings = list(Holding.serializer(), c["holdings"]))
        assertEquals(
            name(c),
            list(Holding.serializer(), c["expected"]),
            namedHoldings(data, list(WatchEntry.serializer(), c["watchlist"])).holdings
        )
    }

    @Test fun gainBarsMatchTheSharedCases() = cases("gainBars").forEach { c ->
        assertEquals(
            name(c),
            list(GainBar.serializer(), c["expected"]),
            gainBars(dec(FinanceData.serializer(), c["data"]))
        )
    }

    @Test fun sectorSharesMatchTheSharedCases() = cases("sectorShares").forEach { c ->
        assertEquals(
            name(c),
            list(Share.serializer(), c["expected"]),
            sectorShares(dec(FinanceData.serializer(), c["data"]), dec(MarketData.serializer(), c["market"]))
        )
    }

    @Test fun realisedGainMatchesTheSharedCases() = cases("realisedGain").forEach { c ->
        assertEquals(name(c), dec(Realised.serializer(), c["expected"]), realisedGain(dec(txnList, c["txns"])))
    }

    @Test fun taxEstimateMatchesTheSharedCases() = cases("taxEstimate").forEach { c ->
        assertEquals(
            name(c),
            dec(TaxEstimate.serializer(), c["expected"]),
            taxEstimate(
                c["rows"]!!.jsonArray.map {
                    num(it.jsonObject["gainNok"])
                }
            )
        )
    }

    @Test fun vixTermMatchesTheSharedCases() = cases("vixTerm").forEach { c ->
        val gauges = dec(MapSerializer(String.serializer(), Gauge.serializer()), c["gauges"])
        val history = dec(MapSerializer(String.serializer(), bars), c["history"] ?: JsonObject(emptyMap()))
        assertEquals(name(c), dec(VixTerm.serializer(), c["expected"]), vixTerm(gauges, history))
    }

    @Test fun stockAskMatchesWeb() = cases("stockAsk").forEach { c ->
        val entry = c["entry"]!!.jsonObject
        val text = stockAsk(
            str(entry["symbol"]),
            entry["name"]?.jsonPrimitive?.content ?: "",
            dec(KeyNumbers.serializer(), c["keyNumbers"]),
            dec(txnList, c["txns"]),
            dec(Earnings.serializer().nullable, c["earnings"]),
            dec(OptionSnap.serializer().nullable, c["options"] ?: JsonNull),
            entry["currency"]?.jsonPrimitive?.content ?: "",
            c["hidden"]?.jsonPrimitive?.boolean ?: false,
        )
        assertEquals(name(c), str(c["expected"]), text)
    }
}
