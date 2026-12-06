package no.pradhan.agentview.nativeapp.finance

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Rect
import no.pradhan.agentview.nativeapp.ui.Tile
import no.pradhan.agentview.nativeapp.ui.treemap
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class WorldLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/world.json").readText()).jsonObject
    private fun cases(key: String) = fx[key]!!.jsonArray.map { it.jsonObject }
    private fun <T> dec(s: KSerializer<T>, e: JsonElement?): T = protocolJson.decodeFromJsonElement(s, e ?: JsonNull)
    private val bars = ListSerializer(Bar.serializer())

    @Test fun changesMatchTheSharedCases() = cases("changes").forEach { c ->
        val got =
            changes(
                dec(bars, c["bars"]),
                dec(ChangeQuote.serializer().nullable, c["quote"]),
                c["today"]!!.jsonPrimitive.content
            )
        assertEquals(c["name"]!!.jsonPrimitive.content, dec(Changes.serializer(), c["expected"]), got)
    }

    @Test fun weeklyPointsMatchTheSharedCases() = cases("weeklyPoints").forEach { c ->
        assertEquals(c["name"]!!.jsonPrimitive.content, dec(bars, c["expected"]), weeklyPoints(dec(bars, c["bars"])))
    }

    @Test fun noDataTextMatchesTheSharedCases() = cases("noDataText").forEach { c ->
        val got = noDataText(c["status"]!!.jsonPrimitive.content, c["reason"]!!.jsonPrimitive.contentOrNull)
        assertEquals(c["name"]!!.jsonPrimitive.content, c["expected"]!!.jsonPrimitive.content, got)
    }

    private val rows = ListSerializer(WorldRow.serializer())
    private fun name(c: Map<String, JsonElement>) = c["name"]!!.jsonPrimitive.content

    @Test fun heatStepMatchesTheSharedCases() = cases("heatStep").forEach { c ->
        assertEquals(name(c), c["expected"]!!.jsonPrimitive.int, heatStep(c["dayPct"]!!.jsonPrimitive.doubleOrNull))
    }

    @Test fun moversMatchTheSharedCases() = cases("movers").forEach { c ->
        val m =
            movers(
                WorldView(companies = WorldSection(dec(rows, c["companies"]))),
                c["n"]!!.jsonPrimitive.int,
                dec(rows, c["watchlist"])
            )
        val want = c["expected"]!!.jsonObject
        assertEquals(name(c), dec(ListSerializer(String.serializer()), want["gainers"]), m.gainers.map { it.key })
        assertEquals(name(c), dec(ListSerializer(String.serializer()), want["losers"]), m.losers.map { it.key })
    }

    @Test fun sectorRowsMatchTheSharedCases() = cases("sectorRows").forEach { c ->
        val got =
            sectorRows(WorldView(sectors = WorldSection(dec(rows, c["sectors"]))), c["range"]!!.jsonPrimitive.content)
        assertEquals(name(c), dec(ListSerializer(SectorBar.serializer()), c["expected"]), got)
    }

    @Test fun treemapMatchesTheSharedCases() = cases("treemap").forEach { c ->
        val got =
            treemap(
                dec(ListSerializer(Tile.serializer()), c["tiles"]),
                c["width"]!!.jsonPrimitive.double,
                c["height"]!!.jsonPrimitive.double
            )
        assertEquals(name(c), dec(ListSerializer(Rect.serializer()), c["expected"]), got)
    }

    @Test fun portfolioShownMatchesTheSharedCases() = cases("portfolioShown").forEach { c ->
        assertEquals(
            name(c),
            c["expected"]!!.jsonPrimitive.boolean,
            portfolioShown(c["pref"]!!.jsonPrimitive.contentOrNull)
        )
    }

    @Test fun marketsAskMatchesTheSharedCases() = cases("marketsAsk").forEach { c ->
        assertEquals(
            name(c),
            c["expected"]!!.jsonPrimitive.content,
            marketsAsk(dec(WorldView.serializer().nullable, c["view"]))
        )
    }

    @Test fun universeMatchesTheSharedList() {
        val want = fx["universe"]!!.jsonArray.map { r ->
            r.jsonArray.map {
                it.jsonPrimitive.content
            }.let { it[0] to WorldMeta(it[1], it[2], it[3], it[4].toDouble()) }
        }
        assertEquals(want, WORLD_META.toList())
    }

    @Test fun detailPageMatchesTheSharedCases() = cases("detailPage").forEach { c ->
        val got = detailPage(c["key"]!!.jsonPrimitive.content, dec(ListSerializer(String.serializer()), c["watchlist"]))
        assertEquals(name(c), c["expected"]!!.jsonPrimitive.contentOrNull, got)
    }

    @Test fun instrumentNumbersMatchTheSharedCases() = cases("instrumentNumbers").forEach { c ->
        val got = instrumentNumbers(dec(InstrumentInput.serializer(), c["input"]), c["now"]!!.jsonPrimitive.long)
        assertEquals(name(c), dec(InstrumentNumbers.serializer(), c["expected"]), got)
    }

    @Test fun watchMoverRowsMatchTheSharedCases() = cases("watchMoverRows").forEach { c ->
        val m = dec(MarketData.serializer(), c["market"])
        assertEquals(name(c), dec(rows, c["expected"]), watchMoverRows(m.watchlist, m.quotes))
    }

    @Test fun parseWorldReadsTheRoutePayload() {
        val w =
            parseWorld(
                """{"syncing":true,"macro":{"rows":[{"key":"TNX.CBOE","name":"US 10Y yield","kind":"rate",""" +
                    """"status":"ok","last":4.21,"changes":{"day":-0.5},"spark":{"closes":[4.1,4.21],"up":true}}],""" +
                    """"asOf":1},"regions":[{"name":"US","rows":[{"key":"SPX.CBOE","status":"unavailable",""" +
                    """"reason":"IB has no contract","spark":{"closes":[],"up":null}}],"error":"boom"}],""" +
                    """"companies":{"rows":[]},"sectors":{"rows":[]}}"""
            )
        assertEquals(true, w.syncing)
        assertEquals(4.21, w.macro.rows[0].last)
        assertEquals("US", w.regions[0].name)
        assertEquals("IB has no contract", w.regions[0].rows[0].reason)
        assertEquals("boom", w.regions[0].error)
    }
}
